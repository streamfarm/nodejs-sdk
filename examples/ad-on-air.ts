/**
 * An ad in the broadcast: adds an ad with its advertiser and ERID (the law
 * on advertising), waits for the broadcast and shows it in the overlay for a
 * minute.
 *
 *   STREAMFARM_API_KEY=sf_… node examples/ad-on-air.ts <streamUuid>
 *
 * Scopes: ads:write, overlay:write, streams:read, streams:write. The stream must
 * be transcoded (the «Реклама» add-on) with «Реклама от спонсоров» on.
 */
import { ConflictError, StreamFarm } from '@streamfarm/sdk';

const streamId = process.argv[2];
if (!streamId) throw new Error('Usage: node examples/ad-on-air.ts <streamUuid>');

const sf = new StreamFarm();

const stream = await sf.streams.get(streamId);
if (!stream.hasPaidPromotion) await sf.streams.update(streamId, { hasPaidPromotion: true });

const ad = await sf.ads.create(streamId, {
  title: 'Скидка 20% по промокоду STREAM',
  advertiser: 'ООО «Ромашка»',
  erid: '2SDnjdXxyz1',
});

await sf.streams.waitUntilLive(streamId, { timeout: 30 * 60_000 });
try {
  const overlay = await sf.overlay.show(streamId, { adUuid: ad.uuid, durationSec: 60 });
  console.log(`On air until ${overlay.shownUntil}`);
} catch (error) {
  // stream_not_transcoded, paid_promotion_off, stream_not_live: the error says which.
  if (error instanceof ConflictError) console.log(`Not shown: ${error.code}`);
  else throw error;
}
