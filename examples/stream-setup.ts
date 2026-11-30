/**
 * A stream from scratch: made in the first region the API lists, pushed to Twitch (with
 * the key saved in the account) and to an RTMP server of your own; prints
 * what to put into OBS and waits for the broadcast.
 *
 *   STREAMFARM_API_KEY=sf_… node examples/stream-setup.ts
 *
 * Scopes: streams:write, streams:credentials, platforms:write, streams:read.
 */
import { ConflictError, StreamFarm, WaitTimeoutError } from '@streamfarm/sdk';

const sf = new StreamFarm();

const [region] = await sf.regions.list();
if (!region) throw new Error('No region to make a stream in');

const stream = await sf.streams.create({
  name: 'Вечерний эфир',
  regionUuid: region.uuid,
  category: 'gaming',
  description: 'Играем и отвечаем на вопросы',
});
console.log(`Stream ${stream.uuid} in ${region.name}`);

try {
  // OK, Twitch and GoodGame take the key saved in the account when none is given.
  await sf.platforms.add(stream.uuid, { type: 'twitch' });
} catch (error) {
  if (error instanceof ConflictError && error.code === 'connection_required') {
    console.log('Twitch: connect it, or save its key, in the account first');
  } else {
    throw error;
  }
}
await sf.platforms.add(stream.uuid, { type: 'custom_1', server: 'rtmp://live.example.org/app', key: 'my-key' });

const { rtmp, whip } = await sf.streams.credentials(stream.uuid);
console.log('OBS → Settings → Stream → Custom:');
console.log(`  Server:     ${rtmp.server}`);
console.log(`  Stream key: ${rtmp.key}`);
if (whip) console.log(`  or WHIP:    ${whip.url} (Bearer token: ${whip.bearerToken})`);

try {
  const live = await sf.streams.waitUntilLive(stream.uuid, { timeout: 10 * 60_000 });
  console.log(`Live: ${live.stats.resolution ?? '?'} at ${live.stats.bitrateKbps} kbit/s, player ${live.playerUrl}`);
} catch (error) {
  if (!(error instanceof WaitTimeoutError)) throw error;
  console.log('No broadcast in 10 minutes');
}
