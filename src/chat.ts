import { ConnectionError, RateLimitError, ServerError, ValidationError } from './errors.js';
import { sleep, type RequestOptions } from './http.js';
import type { Comment, CommentListParams, DeletedComment, DeletedCommentListParams, PlatformType } from './types.js';

/** What `comments.watch` gives: a new comment, or one the streamer deleted. */
export type ChatEvent =
  | { type: 'comment'; comment: Comment }
  | { type: 'deleted'; uuid: string; deletedAt: string };

export interface WatchOptions {
  /** How often to read the chat, ms; 5000 by default (with deletions, 24 requests a minute of the key's 120). */
  interval?: number;
  /** Only comments from these kinds of platform. */
  platformTypes?: readonly PlatformType[];
  /** Give the chat's latest comments first (`historyLimit` of them); false by default: only new ones. */
  includeHistory?: boolean;
  /** How many latest comments the start reads; 100 by default. */
  historyLimit?: number;
  /** Also give `deleted` events; true by default. */
  deletions?: boolean;
  /** Stops the watch: the loop then rejects with the signal's reason. */
  signal?: AbortSignal;
  /**
   * Called for an error the watch rides out: no answer, a server error, the
   * request limit. It then tries again after a pause that doubles with each
   * error in a row (from the interval, at least a second, up to a minute). Other errors (no scope, no stream, no
   * chat in the tariff) end the watch.
   */
  onError?: (error: Error) => void;
}

/** The comment reads the watch makes: Comments' list and listDeleted. */
export interface ChatSource {
  list(streamId: string, params?: CommentListParams, options?: RequestOptions): Promise<Comment[]>;
  listDeleted(streamId: string, params?: DeletedCommentListParams, options?: RequestOptions): Promise<DeletedComment[]>;
}

/** The most a read takes: a full page means more are waiting. */
export const PAGE_LIMIT = 500;
/**
 * An API without `after` (backend before the cursor by arrival) is read by
 * `since`, the platforms' own times, which come late from the platforms read
 * every 15–60 s: each read reaches this far back behind the newest.
 */
export const SINCE_LOOKBACK_MS = 120_000;
/** The shortest pause after an error: an interval of 0 mustn't turn an outage into a loop of requests. */
const MIN_ERROR_PAUSE_MS = 1000;
/** How far deletions are read back behind the last one: a deletion's write can become visible late. */
const DELETIONS_LOOKBACK_MS = 5000;
/** How many of the latest comments given a lost cursor falls back to. */
const CURSOR_FALLBACKS = 3;
/** The longest pause after errors in a row. */
const MAX_ERROR_PAUSE_MS = 60_000;
/** How long a comment given is remembered behind the newest: beyond the API's 5 s reach-back. */
const REMEMBER_MS = 60_000;

const time = (iso: string | null | undefined): number => (iso ? Date.parse(iso) || 0 : 0);
const receivedAt = (comment: Comment): string | undefined => (comment as { receivedAt?: string }).receivedAt;

/** The comment stored last: the API's order with `after` is receivedAt, then uuid. */
function lastStored(comments: Comment[]): Comment | undefined {
  let last: Comment | undefined;
  for (const comment of comments) {
    if (!last) last = comment;
    else {
      const [a, b] = [time(receivedAt(comment)), time(receivedAt(last))];
      if (a > b || (a === b && comment.uuid > last.uuid)) last = comment;
    }
  }
  return last;
}

/**
 * Follows a stream's chat: every new comment once, in the order StreamFarm
 * got them, and the streamer's deletions. Rides out network and server
 * errors; ends on others or when `signal` aborts.
 */
export async function* watchChat(source: ChatSource, streamId: string, options: WatchOptions = {}): AsyncGenerator<ChatEvent, void, undefined> {
  const { interval = 5000, platformTypes, includeHistory = false, historyLimit = 100, deletions = true, signal, onError } = options;
  const request = { signal };

  // Comments given, by uuid, with the time they are ordered by, and the newest of those times.
  const given = new Map<string, number>();
  let newestGiven = 0;
  // How to read on: by `after` (the API has it), by `since` (it hasn't), or not known yet (no comments seen).
  let mode: 'after' | 'since' | 'unknown' = 'unknown';
  let cursor: string | undefined;
  let newestPublished = 0;
  let nextPageSince: string | undefined;

  const deletedGiven = new Map<string, number>();
  let deletedCursor: string | undefined;

  /** Picks how to read on from comments read: their receivedAt says the API has `after`. */
  function settle(comments: Comment[]): void {
    if (!comments.length) return;
    if (comments.some((comment) => receivedAt(comment) !== undefined)) {
      mode = 'after';
      cursor = lastStored(comments)?.uuid;
    } else if (mode === 'unknown') {
      mode = 'since';
    }
  }

  /** The comments not given yet, remembered as given. */
  function fresh(comments: Comment[]): Comment[] {
    const result = comments.filter((comment) => !given.has(comment.uuid));
    for (const comment of result) {
      const at = mode === 'after' ? time(receivedAt(comment)) : time(comment.publishedAt);
      given.set(comment.uuid, at);
      newestGiven = Math.max(newestGiven, at);
    }
    for (const comment of comments) newestPublished = Math.max(newestPublished, time(comment.publishedAt));
    // Forget what the next reads can't return.
    const floor = newestGiven - (mode === 'after' ? REMEMBER_MS : SINCE_LOOKBACK_MS + REMEMBER_MS);
    for (const [uuid, at] of given) if (at < floor) given.delete(uuid);
    return result;
  }

  /** The newest comments, as at the start: while the API's way is unknown or the cursor was lost. */
  async function readLatest(): Promise<Comment[]> {
    const comments = await source.list(streamId, { limit: historyLimit, platformTypes }, request);
    settle(comments);
    return comments;
  }

  /** The next comments; `more`: a full page, read on at once. */
  async function readComments(): Promise<{ comments: Comment[]; more: boolean }> {
    if (mode === 'after' && cursor) {
      let page: Comment[] | undefined;
      // The cursor's comment can go (its platform's connection was removed,
      // or it outlived its keeping): then the latest comments given, newest
      // first, are the cursor instead.
      const fallbacks = [...given.entries()].filter(([uuid]) => uuid !== cursor)
        .sort((a, b) => b[1] - a[1]).slice(0, CURSOR_FALLBACKS).map(([uuid]) => uuid);
      for (const candidate of [cursor, ...fallbacks]) {
        try {
          page = await source.list(streamId, { after: candidate, limit: PAGE_LIMIT, platformTypes }, request);
          cursor = candidate;
          break;
        } catch (error) {
          if (!(error instanceof ValidationError)) throw error;
        }
      }
      if (!page) {
        // None is left: the newest again, without those older than what was given.
        const floor = newestGiven - REMEMBER_MS;
        mode = 'unknown';
        cursor = undefined;
        const latest = await readLatest();
        return { comments: fresh(latest.filter((comment) => time(receivedAt(comment)) >= floor)), more: false };
      }
      // The answer: comments stored up to 5 s before the cursor, the cursor,
      // then up to PAGE_LIMIT stored after it. Its last is the next cursor.
      const at = page.findIndex((comment) => comment.uuid === cursor);
      const later = at >= 0 ? page.length - at - 1 : page.length;
      const comments = fresh(page);
      if (page.length) cursor = page[page.length - 1]!.uuid;
      return { comments, more: later >= PAGE_LIMIT };
    }
    if (mode === 'since') {
      const since = nextPageSince ?? new Date(Math.max(0, newestPublished - SINCE_LOOKBACK_MS)).toISOString();
      const page = await source.list(streamId, { since, limit: PAGE_LIMIT, platformTypes }, request);
      const full = page.length === PAGE_LIMIT;
      nextPageSince = undefined;
      if (full) {
        // Comments of the page's last millisecond may not all have fit: the
        // next page starts a millisecond before it, unless this page started
        // there too (a whole page of one millisecond).
        const last = time(page[page.length - 1]!.publishedAt);
        nextPageSince = new Date(last - 1 > time(since) ? last - 1 : last).toISOString();
      }
      // Comments with receivedAt: the API has `after` now (it was updated meanwhile).
      if (page.some((comment) => receivedAt(comment) !== undefined)) settle(page);
      return { comments: fresh(page), more: full };
    }
    return { comments: fresh(await readLatest()), more: false };
  }

  async function readDeletions(): Promise<{ deleted: DeletedComment[]; more: boolean }> {
    // Read back a little behind the last deletion (those given are dropped):
    // two in one millisecond across a page, or a write visible late.
    const since = deletedCursor ? new Date(time(deletedCursor) - DELETIONS_LOOKBACK_MS).toISOString() : undefined;
    const page = await source.listDeleted(streamId, since ? { since, limit: PAGE_LIMIT } : { limit: 100 }, request);
    const deleted = page.filter((row) => !deletedGiven.has(row.uuid));
    for (const row of page) {
      deletedGiven.set(row.uuid, time(row.deletedAt));
      if (!deletedCursor || time(row.deletedAt) > time(deletedCursor)) deletedCursor = row.deletedAt;
    }
    const floor = time(deletedCursor) - REMEMBER_MS;
    for (const [uuid, at] of deletedGiven) if (at < floor) deletedGiven.delete(uuid);
    return { deleted, more: page.length === PAGE_LIMIT && deleted.length > 0 };
  }

  // The start in steps, so that a step that failed is the only one done again.
  let history: Comment[] | undefined;
  let deletionsStarted = !deletions;
  let started = false;
  // Errors ridden out in a row: the pause after each doubles, up to a minute.
  let failures = 0;
  for (;;) {
    const events: ChatEvent[] = [];
    let more = false;
    let pause = interval;
    try {
      if (!started) {
        if (!history) {
          history = await readLatest();
          fresh(history);
        }
        if (!deletionsStarted) {
          await readDeletions();
          deletionsStarted = true;
        }
        started = true;
        if (includeHistory) for (const comment of history) events.push({ type: 'comment', comment });
      } else {
        const read = await readComments();
        more = read.more;
        for (const comment of read.comments) events.push({ type: 'comment', comment });
        if (deletions) {
          const gone = await readDeletions();
          more ||= gone.more;
          for (const { uuid, deletedAt } of gone.deleted) events.push({ type: 'deleted', uuid, deletedAt });
        }
      }
      failures = 0;
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      const ridden = error instanceof ConnectionError || error instanceof ServerError || error instanceof RateLimitError;
      if (!ridden) throw error;
      onError?.(error);
      more = false;
      failures++;
      pause = Math.min(MAX_ERROR_PAUSE_MS, Math.max(MIN_ERROR_PAUSE_MS, interval) * 2 ** failures);
      if (error instanceof RateLimitError) pause = Math.max(pause, (error.retryAfter ?? 1) * 1000);
    }
    for (const event of events) yield event;
    if (!more) await sleep(pause, signal);
  }
}
