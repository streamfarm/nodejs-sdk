/**
 * The SDK against a real API: `npm run test:live` with
 *
 *   STREAMFARM_API_KEY   a key (sf_…); its scopes decide what is checked
 *   STREAMFARM_BASE_URL  by default production; a local stack: http://localhost:3001/api/public/v1
 *   STREAMFARM_WRITE=1   also make a temporary stream (with a platform, an ad and an
 *                        invitation) and delete it at the end; needs streams:write
 *
 * Every answer is checked against the schemas of spec/openapi.json: an API
 * that answers otherwise than the SDK's types say fails here.
 */
import { readFileSync } from 'node:fs';
import AjvModule from 'ajv';
import addFormatsModule from 'ajv-formats';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError, PermissionError, StreamFarm, type ApiKeyInfo, type Scope, type Stream } from '../../src/index.js';

const apiKey = process.env.STREAMFARM_API_KEY;
const write = process.env.STREAMFARM_WRITE === '1';

const spec = JSON.parse(readFileSync(new URL('../../spec/openapi.json', import.meta.url), 'utf8'));
// ajv and ajv-formats are CommonJS: from ESM, their export is under `default`.
const Ajv = AjvModule.default;
const addFormats = addFormatsModule.default;
const ajv = new Ajv({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema({ components: spec.components }, 'spec');

/** Checks `value` against a schema of the document: `Stream`, … */
function expectSchema(name: string, value: unknown) {
  const validate = ajv.compile({ $ref: `spec#/components/schemas/${name}` });
  const valid = validate(value);
  expect(valid ? [] : validate.errors).toEqual([]);
}

/**
 * Runs `check` if the key has `scope`; with plan_limit (the tariff lacks it)
 * the check passes as skipped, and says so: it was not checked.
 */
async function withScope(key: ApiKeyInfo, scope: Scope, check: () => Promise<void>) {
  if (!key.scopes.includes(scope)) return;
  try {
    await check();
  } catch (error) {
    if (!(error instanceof PermissionError && error.code === 'plan_limit')) throw error;
    console.warn(`Not checked (${scope}), the account's tariff: ${error.message}`);
  }
}

describe.skipIf(!apiKey)('the live API', () => {
  // Made in beforeAll: a skipped describe still runs its body, and without a key the client refuses to start.
  let sf: StreamFarm;
  let key: ApiKeyInfo;

  beforeAll(async () => {
    sf = new StreamFarm({ apiKey, baseUrl: process.env.STREAMFARM_BASE_URL, userAgent: 'sdk-live-test' });
    key = await sf.keyInfo();
  });

  it('knows the key', () => {
    expectSchema('KeyInfo', { key });
  });

  it('lists the regions', async () => {
    for (const region of await sf.regions.list()) expectSchema('Region', region);
  });

  it('reads what the key may read', async () => {
    await withScope(key, 'connections:read', async () => {
      for (const connection of await sf.connections.list()) expectSchema('Connection', connection);
    });
    await withScope(key, 'streams:read', async () => {
      const page = await sf.streams.list({ size: 5 });
      expectSchema('Pagination', page.pagination);
      for (const stream of page.items) expectSchema('Stream', stream);
      const first = page.items[0];
      if (first) expectSchema('Stream', await sf.streams.get(first.uuid));
      expectSchema('Stats', await sf.stats.get({ interval: 'month' }));
      const broadcasts = await sf.broadcasts.list({ size: 5 });
      for (const broadcast of broadcasts.items) expectSchema('Broadcast', broadcast);
    });
    await withScope(key, 'billing:read', async () => {
      expectSchema('Plan', await sf.account.plan());
      for (const payment of (await sf.account.payments({ size: 5 })).items) expectSchema('Payment', payment);
    });
  });

  describe.skipIf(!write)('a temporary stream', () => {
    let stream: Stream | undefined;

    beforeAll(async () => {
      if (!key.scopes.includes('streams:write') || key.streamUuids) return;
      const [region] = await sf.regions.list();
      if (!region) return;
      try {
        stream = await sf.streams.create({ name: `SDK test ${new Date().toISOString()}`, regionUuid: region.uuid, category: 'education' });
      } catch (error) {
        // The account is at its tariff's streams: nothing to write to.
        if (!(error instanceof PermissionError && error.code === 'plan_limit')) throw error;
        console.warn(`No temporary stream: ${error.message}`);
      }
    });

    afterAll(async () => {
      if (stream) await sf.streams.delete(stream.uuid);
    });

    it('is made, changed and read', async () => {
      if (!stream) return;
      expectSchema('Stream', stream);
      const changed = await sf.streams.update(stream.uuid, { name: 'SDK test, renamed', enableComments: false });
      expect(changed.name).toBe('SDK test, renamed');
      await withScope(key, 'streams:credentials', async () => {
        const credentials = await sf.streams.credentials(stream!.uuid);
        expectSchema('Credentials', credentials);
        expect(credentials.rtmp.url).toMatch(/^rtmp:\/\//);
        // A new key for the test's own stream: the same server and first half, another secret.
        const renewed = await sf.streams.regenerateCredentials(stream!.uuid);
        expectSchema('Credentials', renewed);
        expect(renewed.rtmp.server).toBe(credentials.rtmp.server);
        expect(renewed.rtmp.key).not.toBe(credentials.rtmp.key);
        expect(renewed.rtmp.key.split('/')[0]).toBe(credentials.rtmp.key.split('/')[0]);
        // The ready-made OBS profile carries that key only when asked for.
        const tiers = await sf.streams.obsProfiles(stream!.uuid);
        expect(tiers.length).toBeGreaterThan(0);
        for (const tier of tiers) expectSchema('ObsProfile', tier);
        const profile = await sf.streams.obsProfile(stream!.uuid, tiers[0]!.tier, { withKey: true });
        expectSchema('ObsProfileFiles', profile);
        const service = JSON.parse(profile.files.find((file) => file.name === 'service.json')!.content) as { settings: { key: string } };
        expect(service.settings.key).toBe(renewed.rtmp.key);
        const keyless = await sf.streams.obsProfile(stream!.uuid, tiers[0]!.tier);
        expect(keyless.files.find((file) => file.name === 'service.json')!.content).not.toContain(renewed.rtmp.key);
      });
    });

    it('gets a platform, switched off and on, moved and removed', async () => {
      if (!stream) return;
      await withScope(key, 'platforms:write', async () => {
        const platform = await sf.platforms.add(stream!.uuid, { type: 'custom_1', server: 'rtmp://example.com/live', key: 'sdk-test-key' });
        expectSchema('Platform', platform);
        expect((await sf.platforms.disable(stream!.uuid, platform.uuid)).enabled).toBe(false);
        expect((await sf.platforms.enable(stream!.uuid, platform.uuid)).enabled).toBe(true);
        const moved = await sf.platforms.setDestination(stream!.uuid, platform.uuid, { server: 'rtmp://example.com/app', key: 'sdk-test-key-2' });
        expect(moved.server).toBe('rtmp://example.com/app');
        if (key.scopes.includes('platforms:read')) {
          const platforms = await sf.platforms.list(stream!.uuid);
          expect(platforms.map((p) => p.uuid)).toContain(platform.uuid);
        }
        await sf.platforms.delete(stream!.uuid, platform.uuid);
      });
    });

    it('gets an ad, and the overlay of a stream off air is empty', async () => {
      if (!stream) return;
      await withScope(key, 'ads:write', async () => {
        const ad = await sf.ads.create(stream!.uuid, { title: 'SDK test ad', advertiser: 'ООО «Тест»', erid: 'SDKTEST' });
        expectSchema('Ad', ad);
        expect((await sf.ads.update(stream!.uuid, ad.uuid, { erid: null })).erid).toBeNull();
        if (key.scopes.includes('ads:read')) {
          expectSchema('Overlay', await sf.overlay.get(stream!.uuid));
          expect((await sf.ads.list(stream!.uuid)).map((a) => a.uuid)).toContain(ad.uuid);
        }
        await sf.ads.delete(stream!.uuid, ad.uuid);
      });
    });

    it('reads its empty chat', async () => {
      if (!stream) return;
      await withScope(key, 'comments:read', async () => {
        expect(await sf.comments.list(stream!.uuid)).toEqual([]);
        expectSchema('CommentCounts', await sf.comments.counts(stream!.uuid));
        expect(await sf.comments.listDeleted(stream!.uuid)).toEqual([]);
      });
    });

    it('invites a guest to the studio and revokes the invitation', async () => {
      if (!stream) return;
      await withScope(key, 'studio:write', async () => {
        // A region without guests, or without its room server (a local stack without LiveKit): nothing more to check.
        const noRoom = (error: unknown) => error instanceof ApiError && ['studio_unavailable', 'studio_server_unavailable'].includes(error.code);
        let invite;
        try {
          const created = await sf.studio.createInvite(stream!.uuid, { label: 'SDK test', expiresInHours: 1 });
          invite = created.invite;
          expectSchema('StudioInvite', invite);
          expect(created.url).toMatch(/\/join\//);
          if (key.scopes.includes('studio:read')) expectSchema('Studio', await sf.studio.get(stream!.uuid));
        } catch (error) {
          if (!noRoom(error)) throw error;
        } finally {
          if (invite) await sf.studio.revokeInvite(stream!.uuid, invite.uuid);
        }
      });
    });
  });
});
