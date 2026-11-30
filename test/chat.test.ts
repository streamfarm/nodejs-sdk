import { describe, expect, it } from 'vitest';
import { PAGE_LIMIT, watchChat, type ChatEvent, type ChatSource } from '../src/chat.js';
import { ApiError, PermissionError, RateLimitError, ServerError, ValidationError, apiErrorFor } from '../src/errors.js';
import type { Comment, CommentListParams, DeletedComment, DeletedCommentListParams } from '../src/types.js';

const STREAM = '7f3c9a1e-2b4d-4e6f-8a0b-1c2d3e4f5a6b';
const at = (seconds: number) => new Date(Date.UTC(2026, 10, 30, 10, 0, 0) + seconds * 1000).toISOString();
const t = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0);

function comment(uuid: string, published: number, received = published, platform = 'twitch'): Comment {
  return {
    uuid,
    platform: { uuid: null, type: platform },
    author: `author-${uuid}`,
    authorId: null,
    avatar: null,
    message: `message ${uuid}`,
    fragments: null,
    publishedAt: at(published),
    receivedAt: at(received),
    isOwner: false,
    isModerator: false,
    isSponsor: false,
    deletedAt: null,
  };
}

function apiError(status: number, code: string): ApiError {
  return apiErrorFor({ status, code, message: code, method: 'GET', path: '/x', correlationId: null, rateLimit: null, retryAfter: 0 });
}

/**
 * The chat as the API serves it: `after` reads by the time comments were
 * stored, reaching back 5 s; `since` by the platforms' times; neither: the
 * newest. `withAfter: false` is an API before the cursor by arrival: no
 * receivedAt in the answers, `after` ignored.
 */
class FakeChat implements ChatSource {
  comments: Comment[] = [];
  deleted: DeletedComment[] = [];
  withAfter = true;
  reads: CommentListParams[] = [];
  /** Run before each comment read: the test adds comments or failures there. */
  beforeRead: (read: number) => void = () => {};
  failures: ApiError[] = [];

  async list(_streamId: string, params: CommentListParams = {}): Promise<Comment[]> {
    this.reads.push(params);
    this.beforeRead(this.reads.length);
    const failure = this.failures.shift();
    if (failure) throw failure;
    const limit = params.limit ?? 100;
    let rows = [...this.comments];
    if (params.after && this.withAfter) {
      const cursor = rows.find((row) => row.uuid === params.after);
      if (!cursor) throw apiError(400, 'bad_request');
      // As the API: up to 50 stored 5 s before the cursor, the cursor, then up to `limit` after it.
      const order = (a: Comment, b: Comment) => t(a.receivedAt) - t(b.receivedAt) || a.uuid.localeCompare(b.uuid);
      const sorted = rows.sort(order);
      const at = sorted.indexOf(cursor);
      const before = sorted.slice(0, at + 1).filter((row) => t(row.receivedAt) > t(cursor.receivedAt) - 5000).slice(-51);
      rows = [...before, ...sorted.slice(at + 1, at + 1 + limit)];
    } else if (params.since) {
      rows = rows
        .filter((row) => t(row.publishedAt) > t(String(params.since)))
        .sort((a, b) => t(a.publishedAt) - t(b.publishedAt) || a.uuid.localeCompare(b.uuid))
        .slice(0, limit);
    } else {
      rows = rows
        .sort((a, b) => t(b.publishedAt) - t(a.publishedAt) || b.uuid.localeCompare(a.uuid))
        .slice(0, limit)
        .reverse();
    }
    return this.withAfter ? rows : rows.map(({ receivedAt: _, ...row }) => row as Comment);
  }

  async listDeleted(_streamId: string, params: DeletedCommentListParams = {}): Promise<DeletedComment[]> {
    const rows = [...this.deleted].sort((a, b) => t(a.deletedAt) - t(b.deletedAt));
    if (params.since) return rows.filter((row) => t(row.deletedAt) > t(String(params.since))).slice(0, params.limit ?? 100);
    return rows.slice(-(params.limit ?? 100));
  }
}

/** The first `count` events of a watch, then it stops. */
async function take(source: ChatSource, count: number, options: Parameters<typeof watchChat>[2] & { timeout?: number } = {}): Promise<ChatEvent[]> {
  const events: ChatEvent[] = [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`only ${events.length} of ${count} events came`)), options.timeout ?? 3000);
  try {
    for await (const event of watchChat(source, STREAM, { interval: 1, signal: controller.signal, ...options })) {
      events.push(event);
      if (events.length === count) break;
    }
  } finally {
    clearTimeout(timer);
  }
  return events;
}

const uuids = (events: ChatEvent[]) => events.map((event) => (event.type === 'comment' ? event.comment.uuid : `-${event.uuid}`));

describe('comments.watch', () => {
  it('gives only new comments by default, the history first with includeHistory', async () => {
    const chat = new FakeChat();
    chat.comments = [comment('a', 0), comment('b', 1)];
    chat.beforeRead = (read) => {
      if (read === 2) chat.comments.push(comment('c', 10));
    };
    expect(uuids(await take(chat, 1))).toEqual(['c']);

    chat.comments = [comment('a', 0), comment('b', 1)];
    chat.reads = [];
    expect(uuids(await take(chat, 3, { includeHistory: true }))).toEqual(['a', 'b', 'c']);
  });

  it('reads on after the last comment stored, and gets a YouTube comment that came late', async () => {
    const chat = new FakeChat();
    chat.comments = [comment('a', 0)];
    chat.beforeRead = (read) => {
      if (read === 2) chat.comments.push(comment('b', 10, 10));
      // Written on YouTube at 5 s, stored at 20 s: after b, by the platform's time before it.
      if (read === 3) chat.comments.push(comment('y', 5, 20, 'youtube'));
    };
    expect(uuids(await take(chat, 2))).toEqual(['b', 'y']);
    expect(chat.reads.slice(1, 3).map((read) => read.after)).toEqual(['a', 'b']);
    expect(chat.reads[1]!.limit).toBe(PAGE_LIMIT);
  });

  it('gives a comment once though the API reaches back 5 seconds', async () => {
    const chat = new FakeChat();
    chat.comments = [comment('a', 0)];
    chat.beforeRead = (read) => {
      if (read === 2) chat.comments.push(comment('b', 1, 1), comment('c', 2, 2));
      if (read === 4) chat.comments.push(comment('d', 3, 3));
    };
    expect(uuids(await take(chat, 3))).toEqual(['b', 'c', 'd']);
  });

  it('reads a full page on at once', async () => {
    const chat = new FakeChat();
    const readAt: number[] = [];
    chat.comments = [comment('a', 0)];
    chat.beforeRead = (read) => {
      readAt.push(Date.now());
      if (read === 2) {
        for (let i = 0; i < PAGE_LIMIT + 3; i++) chat.comments.push(comment(`n${String(i).padStart(4, '0')}`, 10 + i, 10 + i));
      }
    };
    const events = await take(chat, PAGE_LIMIT + 3, { interval: 500 });
    expect(new Set(uuids(events)).size).toBe(PAGE_LIMIT + 3);
    // Read 3 (the rest) right after read 2 (a full page), not an interval later.
    expect(readAt[2]! - readAt[1]!).toBeLessThan(250);
  });

  it('gets through a burst of comments stored in the same second', async () => {
    const chat = new FakeChat();
    const burst = 2 * PAGE_LIMIT + 200;
    chat.comments = [comment('a', 0)];
    chat.beforeRead = (read) => {
      // A YouTube page of comments, stored one after another within a second.
      if (read === 2) for (let i = 0; i < burst; i++) chat.comments.push(comment(`b${String(i).padStart(5, '0')}`, 1, 1, 'youtube'));
      if (read === 6) chat.comments.push(comment('z', 2, 2));
    };
    const events = await take(chat, burst + 1);
    expect(new Set(uuids(events)).size).toBe(burst + 1);
    expect(uuids(events).at(-1)).toBe('z');
  });

  it('does not swallow comments when the start fails halfway', async () => {
    const chat = new FakeChat();
    const deletions = chat.listDeleted.bind(chat);
    let deletionReads = 0;
    // The start's first read of deletions fails; meanwhile b comes.
    chat.listDeleted = async (...args) => {
      if (++deletionReads === 1) {
        chat.comments.push(comment('b', 1));
        throw apiError(503, 'http_error');
      }
      return deletions(...args);
    };
    chat.comments = [comment('a', 0)];
    expect(uuids(await take(chat, 1))).toEqual(['b']);
  });

  it('falls back to an earlier comment given when the cursor comment is gone', async () => {
    const chat = new FakeChat();
    chat.comments = [comment('a', 0, 0, 'youtube'), comment('b', 1, 1, 'twitch')];
    chat.beforeRead = (read) => {
      if (read === 2) chat.comments.push(comment('c', 2, 2, 'youtube'));
      // The streamer disconnects Twitch: b and its platform's comments go.
      if (read === 3) chat.comments = chat.comments.filter((row) => row.platform.type !== 'twitch');
      if (read === 4) chat.comments.push(comment('d', 3, 3, 'youtube'));
    };
    expect(uuids(await take(chat, 2, { includeHistory: false }))).toEqual(['c', 'd']);
  });

  it('repeats nothing old when no earlier comment is left as a cursor', async () => {
    const chat = new FakeChat();
    // Comments of long ago, then x, the cursor.
    chat.comments = [comment('old1', -600, -600), comment('old2', -500, -500), comment('x', 0, 0, 'twitch')];
    chat.beforeRead = (read) => {
      if (read === 2) chat.comments = [comment('old1', -600, -600), comment('old2', -500, -500), comment('y', 1, 1)];
    };
    expect(uuids(await take(chat, 1))).toEqual(['y']);
  });

  it('starts from the newest again when no comment given is left', async () => {
    const chat = new FakeChat();
    chat.comments = [comment('a', 0), comment('b', 1)];
    chat.beforeRead = (read) => {
      // a and b went with their platform's connection; c came meanwhile.
      if (read === 2) chat.comments = [comment('c', 5)];
    };
    expect(uuids(await take(chat, 1))).toEqual(['c']);
    // b, then a as the fallback, then the newest.
    expect(chat.reads.slice(1, 4).map((read) => read.after)).toEqual(['b', 'a', undefined]);
  });

  it('starts reading by `after` once an empty chat gets its first comment', async () => {
    const chat = new FakeChat();
    chat.beforeRead = (read) => {
      if (read === 3) chat.comments.push(comment('a', 0));
      if (read === 4) chat.comments.push(comment('b', 1));
    };
    expect(uuids(await take(chat, 2))).toEqual(['a', 'b']);
    expect(chat.reads[3]).toMatchObject({ after: 'a' });
  });

  it('on an API without `after`, reads by `since` reaching 2 minutes back, so late comments still come', async () => {
    const chat = new FakeChat();
    chat.withAfter = false;
    chat.comments = [comment('a', 0)];
    chat.beforeRead = (read) => {
      if (read === 2) chat.comments.push(comment('b', 60));
      if (read === 3) chat.comments.push(comment('y', 30, 70, 'youtube'));
    };
    expect(uuids(await take(chat, 2))).toEqual(['b', 'y']);
    expect(chat.reads[1]).toMatchObject({ since: at(-120) });
    expect(chat.reads[2]).toMatchObject({ since: at(-60) });
    expect(chat.reads.every((read) => read.after === undefined)).toBe(true);
  });

  it('on an API without `after`, misses no comment of a millisecond that spans two pages', async () => {
    const chat = new FakeChat();
    chat.withAfter = false;
    chat.comments = [comment('a', 0)];
    chat.beforeRead = (read) => {
      if (read === 2) {
        for (let i = 0; i < PAGE_LIMIT - 1; i++) chat.comments.push(comment(`n${String(i).padStart(4, '0')}`, 1));
        // Three in one millisecond: the page ends after the first of them.
        for (const id of ['t1', 't2', 't3']) chat.comments.push(comment(id, 2));
      }
    };
    const events = await take(chat, PAGE_LIMIT + 2);
    expect(new Set(uuids(events)).size).toBe(PAGE_LIMIT + 2);
    expect(uuids(events).slice(-3)).toEqual(['t1', 't2', 't3']);
  });

  it('moves on to `after` when the API gets it mid-watch', async () => {
    const chat = new FakeChat();
    chat.withAfter = false;
    chat.comments = [comment('a', 0)];
    chat.beforeRead = (read) => {
      if (read === 2) {
        chat.withAfter = true;
        chat.comments.push(comment('b', 1));
      }
      if (read === 3) chat.comments.push(comment('c', 2));
    };
    expect(uuids(await take(chat, 2))).toEqual(['b', 'c']);
    expect(chat.reads[2]).toMatchObject({ after: 'b' });
  });

  it('gives the deletions after the start, once', async () => {
    const chat = new FakeChat();
    chat.comments = [comment('a', 0), comment('b', 1)];
    chat.deleted = [{ uuid: 'old', deletedAt: at(-50) }];
    chat.beforeRead = (read) => {
      if (read === 2) chat.deleted.push({ uuid: 'a', deletedAt: at(5) });
      if (read === 3) chat.comments.push(comment('c', 6));
    };
    const events = await take(chat, 2);
    expect(events).toEqual([{ type: 'deleted', uuid: 'a', deletedAt: at(5) }, expect.objectContaining({ type: 'comment' })]);

    chat.reads = [];
    const withoutDeletions = new FakeChat();
    withoutDeletions.comments = [comment('a', 0)];
    withoutDeletions.deleted = [{ uuid: 'a', deletedAt: at(1) }];
    withoutDeletions.beforeRead = (read) => {
      if (read === 2) withoutDeletions.comments.push(comment('b', 2));
    };
    expect(uuids(await take(withoutDeletions, 1, { deletions: false }))).toEqual(['b']);
  });

  it('gives a deletion whose write became visible late', async () => {
    const chat = new FakeChat();
    chat.comments = [comment('a', 0), comment('b', 1), comment('c', 2)];
    chat.beforeRead = (read) => {
      if (read === 2) chat.deleted.push({ uuid: 'b', deletedAt: at(10) });
      // a's deletion, made at 9 s, became visible after b's, at 10 s, was read.
      if (read === 3) chat.deleted.push({ uuid: 'a', deletedAt: at(9) });
    };
    expect(uuids(await take(chat, 2))).toEqual(['-b', '-a']);
  });

  it('passes the platforms on to every read', async () => {
    const chat = new FakeChat();
    chat.beforeRead = (read) => {
      if (read === 2) chat.comments.push(comment('a', 0));
    };
    await take(chat, 1, { platformTypes: ['youtube', 'twitch'] });
    expect(chat.reads.every((read) => read.platformTypes?.join() === 'youtube,twitch')).toBe(true);
  });

  it('rides out server errors and the request limit, telling onError', async () => {
    const chat = new FakeChat();
    const seen: Error[] = [];
    chat.comments = [comment('a', 0)];
    chat.failures = [apiError(503, 'http_error')];
    chat.beforeRead = (read) => {
      // Reads 1 and 2 fail, read 3 is the start, read 4 finds b.
      if (read === 2) chat.failures.push(apiError(429, 'rate_limited'));
      if (read === 4) chat.comments.push(comment('b', 1));
    };
    expect(uuids(await take(chat, 1, { onError: (error) => seen.push(error), timeout: 10_000 }))).toEqual(['b']);
    expect(seen.map((error) => error.constructor)).toEqual([ServerError, RateLimitError]);
  }, 20_000);

  it('ends on an error it cannot ride out', async () => {
    const chat = new FakeChat();
    chat.failures = [apiError(403, 'plan_limit')];
    await expect(take(chat, 1)).rejects.toBeInstanceOf(PermissionError);

    chat.failures = [apiError(400, 'bad_request')];
    await expect(take(chat, 1)).rejects.toBeInstanceOf(ValidationError);
  });

  it('stops when the signal aborts', async () => {
    const chat = new FakeChat();
    const controller = new AbortController();
    const watch = watchChat(chat, STREAM, { interval: 10_000, signal: controller.signal });
    const next = watch.next();
    setTimeout(() => controller.abort(new Error('done')), 20);
    await expect(next).rejects.toThrow('done');
  });
});
