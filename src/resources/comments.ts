import { watchChat, type ChatEvent, type WatchOptions } from '../chat.js';
import { segment, type RequestOptions } from '../http.js';
import type {
  Comment,
  CommentBanParams,
  CommentCountParams,
  CommentCounts,
  CommentListParams,
  DeletedComment,
  DeletedCommentListParams,
} from '../types.js';
import { Resource } from './base.js';

const commentsPath = (streamId: string) => `/streams/${segment(streamId, 'streamId')}/comments`;

/** A stream's chat: comments from every platform. The unified chat comes with the Pro tariff. */
export class Comments extends Resource {
  /**
   * Comments, oldest first (`comments:read`). Without `after` or `since`,
   * the latest `limit`. To follow the chat, use `watch`, or pass the last
   * comment's `uuid` as `after` and drop the ones you have.
   */
  async list(streamId: string, params: CommentListParams = {}, options?: RequestOptions): Promise<Comment[]> {
    const { after, since, limit, platformTypes } = params;
    return this.items({ method: 'GET', path: commentsPath(streamId), query: { after, since, limit, platformType: platformTypes } }, options);
  }

  /** Comments the streamer deleted, to drop them from a copy of the chat (`comments:read`). */
  async listDeleted(streamId: string, params: DeletedCommentListParams = {}, options?: RequestOptions): Promise<DeletedComment[]> {
    const { since, limit } = params;
    return this.items({ method: 'GET', path: `${commentsPath(streamId)}/deleted`, query: { since, limit } }, options);
  }

  /** How many comments the chat has, in all and by kind of platform (`comments:read`). */
  async counts(streamId: string, params: CommentCountParams = {}, options?: RequestOptions): Promise<CommentCounts> {
    const { since, platformTypes } = params;
    return this.transport.request({ method: 'GET', path: `${commentsPath(streamId)}/counts`, query: { since, platformType: platformTypes } }, options);
  }

  /** Deletes a comment on its platform and returns it, deleted (`comments:moderate`). */
  async delete(streamId: string, commentId: string, options?: RequestOptions): Promise<Comment> {
    return this.item({ method: 'DELETE', path: `${commentsPath(streamId)}/${segment(commentId, 'commentId')}` }, options);
  }

  /** Bans the comment's author on its platform: for `durationSec` (a timeout), or for good without it (`comments:moderate`). */
  async ban(streamId: string, commentId: string, params: CommentBanParams = {}, options?: RequestOptions): Promise<void> {
    return this.none({ method: 'POST', path: `${commentsPath(streamId)}/${segment(commentId, 'commentId')}/ban`, body: params }, options);
  }

  /**
   * Follows the chat: `for await (const event of sf.comments.watch(id))`
   * gives each new comment once and the streamer's deletions, until you
   * break out or `signal` aborts (`comments:read`).
   */
  watch(streamId: string, options: WatchOptions = {}): AsyncGenerator<ChatEvent, void, undefined> {
    return watchChat(this, streamId, options);
  }
}
