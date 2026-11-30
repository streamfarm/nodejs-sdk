/**
 * Last month in numbers: time on air and traffic by Moscow days, then the
 * month's broadcasts (times in UTC) and how each ended.
 *
 *   STREAMFARM_API_KEY=sf_… node examples/monthly-report.ts
 *
 * Scope: streams:read.
 */
import { StreamFarm } from '@streamfarm/sdk';

const sf = new StreamFarm();

const now = new Date();
const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
const day = (date: Date) => date.toISOString().slice(0, 10);
const hours = (seconds: number) => (seconds / 3600).toFixed(1);
const gb = (bytes: number) => (bytes / 1e9).toFixed(2);

const stats = await sf.stats.get({ from: day(from), to: day(to), interval: 'day', timeZone: 'Europe/Moscow' });
console.log(`${day(from)} … ${day(to)}: ${hours(stats.totals.seconds)} h on air, ${stats.totals.broadcasts} broadcasts, `
  + `${gb(stats.totals.bytesIn)} GB in, ${gb(stats.totals.bytesOut)} GB out`);
for (const platform of stats.platforms) console.log(`  ${platform.type}: ${hours(platform.seconds)} h`);

for await (const broadcast of sf.broadcasts.all({ from, to: new Date(to.getTime() + 86_400_000) })) {
  console.log(`${broadcast.startedAt}  ${broadcast.stream?.name ?? "(deleted stream)"}  ${Math.round(broadcast.seconds / 60)} min  ${broadcast.endReason ?? 'on air'}`);
}
