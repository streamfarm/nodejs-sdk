/**
 * A chat moderator: follows the stream's chat on every platform, deletes
 * comments with forbidden words and gives their authors a 10-minute timeout.
 * Stops on Ctrl+C.
 *
 *   STREAMFARM_API_KEY=sf_… node examples/chat-bot.ts <streamUuid>
 *
 * Scopes: comments:read, comments:moderate. The unified chat comes with the Pro tariff.
 */
import { ApiError, StreamFarm } from '@streamfarm/sdk';

const streamId = process.argv[2];
if (!streamId) throw new Error('Usage: node examples/chat-bot.ts <streamUuid>');

const FORBIDDEN = [/казино/i, /https?:\/\/\S+/i];
const sf = new StreamFarm();
const stop = new AbortController();
process.on('SIGINT', () => stop.abort(new Error('stopped')));

try {
  for await (const event of sf.comments.watch(streamId, {
    signal: stop.signal,
    onError: (error) => console.warn(`The chat didn't answer, trying again: ${error.message}`),
  })) {
    if (event.type === 'deleted') {
      console.log(`× ${event.uuid} deleted`);
      continue;
    }
    const { comment } = event;
    console.log(`[${comment.platform.type}] ${comment.author}: ${comment.message}`);
    if (comment.isOwner || comment.isModerator || !FORBIDDEN.some((word) => word.test(comment.message ?? ''))) continue;
    try {
      await sf.comments.delete(streamId, comment.uuid);
      await sf.comments.ban(streamId, comment.uuid, { durationSec: 600 });
    } catch (error) {
      // Not every platform lets a comment be deleted or its author banned (`not_supported`).
      if (!(error instanceof ApiError)) throw error;
      console.warn(`Couldn't moderate ${comment.uuid}: ${error.code}`);
    }
  }
} catch (error) {
  if (!stop.signal.aborted) throw error;
}
