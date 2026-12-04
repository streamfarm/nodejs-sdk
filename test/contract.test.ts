import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { StreamFarm } from '../src/index.js';
import { client, fakeFetch, json } from './helpers.js';

/**
 * The SDK against the API's OpenAPI document (spec/openapi.json): every
 * operation has its method, each sends the method, path, query and body the
 * document describes, and gives back the answer unwrapped. The answers are
 * the document's examples.
 */

type Operation = {
  operationId: string;
  parameters?: Array<{ name: string; in: string }>;
  requestBody?: { content: { 'application/json': { example?: unknown } } };
  responses: Record<string, { content?: { 'application/json': { example?: unknown } } }>;
};

const spec = JSON.parse(readFileSync(new URL('../spec/openapi.json', import.meta.url), 'utf8')) as {
  paths: Record<string, Record<string, Operation>>;
};

const S = '7f3c9a1e-2b4d-4e6f-8a0b-1c2d3e4f5a6b';
const P = '9d2e5b70-4c1f-4e8a-a3d6-7f0b2c9e1a58';
const A = '3a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const C = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f';
const I = 'e4b7a912-3c5d-4f6e-8a1b-9c0d2e3f4a5b';
const PARAMS: Record<string, string> = { streamId: S, platformId: P, adId: A, commentId: C, inviteId: I, identity: 'guest a/1', tier: 'medium' };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Call = (sf: StreamFarm, body: any) => Promise<unknown>;

/** Each operation's SDK calls; together their queries use every parameter the operation has. */
const CALLS: Record<string, Call[]> = {
  get: [(sf) => sf.keyInfo()],
  getRegions: [(sf) => sf.regions.list()],
  getConnections: [(sf) => sf.connections.list()],
  getStreams: [(sf) => sf.streams.list({ page: 2, size: 10, search: 'вечер' })],
  postStreams: [(sf, body) => sf.streams.create(body)],
  getStreamsByStreamId: [(sf) => sf.streams.get(S)],
  patchStreamsByStreamId: [(sf, body) => sf.streams.update(S, body)],
  deleteStreamsByStreamId: [(sf) => sf.streams.delete(S)],
  postStreamsByStreamIdActivate: [(sf) => sf.streams.activate(S)],
  getStreamsByStreamIdCredentials: [(sf) => sf.streams.credentials(S)],
  postStreamsByStreamIdCredentialsRegenerate: [(sf) => sf.streams.regenerateCredentials(S)],
  getStreamsByStreamIdObsProfiles: [(sf) => sf.streams.obsProfiles(S), (sf) => sf.streams.obsProfiles(S, { orientation: 'vertical' })],
  getStreamsByStreamIdObsProfilesByTier: [
    (sf) => sf.streams.obsProfile(S, 'medium'),
    (sf) => sf.streams.obsProfile(S, 'medium', { orientation: 'vertical', encoder: 'nvidia', withKey: true, lang: 'en' }),
  ],
  getStreamsByStreamIdPlatforms: [(sf) => sf.platforms.list(S)],
  postStreamsByStreamIdPlatforms: [(sf, body) => sf.platforms.add(S, body)],
  putStreamsByStreamIdPlatformsByPlatformIdDestination: [(sf, body) => sf.platforms.setDestination(S, P, body)],
  postStreamsByStreamIdPlatformsByPlatformIdEnable: [(sf) => sf.platforms.enable(S, P)],
  postStreamsByStreamIdPlatformsByPlatformIdDisable: [(sf) => sf.platforms.disable(S, P)],
  deleteStreamsByStreamIdPlatformsByPlatformId: [(sf) => sf.platforms.delete(S, P)],
  getStreamsByStreamIdAds: [(sf) => sf.ads.list(S)],
  postStreamsByStreamIdAds: [(sf, body) => sf.ads.create(S, body)],
  patchStreamsByStreamIdAdsByAdId: [(sf, body) => sf.ads.update(S, A, body)],
  deleteStreamsByStreamIdAdsByAdId: [(sf) => sf.ads.delete(S, A)],
  getStreamsByStreamIdOverlay: [(sf) => sf.overlay.get(S)],
  postStreamsByStreamIdOverlayShow: [(sf, body) => sf.overlay.show(S, body)],
  postStreamsByStreamIdOverlayHide: [(sf) => sf.overlay.hide(S)],
  getStreamsByStreamIdComments: [
    (sf) => sf.comments.list(S, { after: C, limit: 50, platformTypes: ['twitch', 'youtube'] }),
    (sf) => sf.comments.list(S, { since: new Date('2026-10-19T15:00:00Z') }),
  ],
  getStreamsByStreamIdCommentsCounts: [(sf) => sf.comments.counts(S, { since: '2026-10-19T15:00:00Z', platformTypes: ['twitch'] })],
  getStreamsByStreamIdCommentsDeleted: [(sf) => sf.comments.listDeleted(S, { since: '2026-10-19T15:00:00Z', limit: 10 })],
  deleteStreamsByStreamIdCommentsByCommentId: [(sf) => sf.comments.delete(S, C)],
  postStreamsByStreamIdCommentsByCommentIdBan: [(sf, body) => sf.comments.ban(S, C, body)],
  getStreamsByStreamIdStudio: [(sf) => sf.studio.get(S)],
  getStreamsByStreamIdStudioParticipants: [(sf) => sf.studio.participants(S)],
  deleteStreamsByStreamIdStudioParticipantsByIdentity: [(sf) => sf.studio.removeParticipant(S, 'guest a/1')],
  getStreamsByStreamIdStudioInvites: [(sf) => sf.studio.invites(S)],
  postStreamsByStreamIdStudioInvites: [(sf, body) => sf.studio.createInvite(S, body)],
  deleteStreamsByStreamIdStudioInvitesByInviteId: [(sf) => sf.studio.revokeInvite(S, I)],
  postStreamsByStreamIdStudioToken: [(sf) => sf.studio.hostToken(S)],
  getStats: [(sf) => sf.stats.get({ from: '2026-11-01', to: '2026-11-30', interval: 'day', timeZone: 'Europe/Moscow', streamUuid: S })],
  getBroadcasts: [(sf) => sf.broadcasts.list({ page: 1, size: 20, streamUuid: S, from: '2026-11-01T00:00:00Z', to: new Date('2026-12-01T00:00:00Z') })],
  getAccountPlan: [(sf) => sf.account.plan()],
  getAccountPayments: [(sf) => sf.account.payments({ page: 1, size: 20 })],
};

const operations = Object.entries(spec.paths).flatMap(([path, ops]) =>
  Object.entries(ops).map(([method, op]) => ({ path, method: method.toUpperCase(), op })));

/** What the SDK gives back for an answer: unwrapped as each method documents. */
function unwrapped(operationId: string, example: unknown): unknown {
  if (example === undefined) return undefined;
  const body = example as Record<string, unknown>;
  if (operationId === 'postStreamsByStreamIdStudioInvites') return { invite: body.item, url: body.url };
  if ('pagination' in body) return body;
  if ('item' in body) return body.item;
  if ('items' in body) return body.items;
  if ('key' in body) return body.key;
  return body;
}

describe('the SDK against the API document', () => {
  it('has a call for every operation and no call for one that is gone', () => {
    const ids = operations.map(({ op }) => op.operationId).sort();
    expect(Object.keys(CALLS).sort()).toEqual(ids);
  });

  for (const { path, method, op } of operations) {
    it(`${method} ${path} — ${op.operationId}`, async () => {
      const [status, response] = Object.entries(op.responses).find(([code]) => code.startsWith('2'))!;
      const example = response.content?.['application/json'].example;
      const body = op.requestBody?.content['application/json'].example;
      const calls = CALLS[op.operationId] ?? [];
      expect(calls.length).toBeGreaterThan(0);

      const sentQuery = new Set<string>();
      for (const call of calls) {
        const { fetch, requests } = fakeFetch(json(example, Number(status)));
        const result = await call(client(fetch), body);

        expect(requests).toHaveLength(1);
        const [request] = requests;
        expect(request!.method).toBe(method);
        const expectedPath = path.replace(/\{(\w+)\}/g, (_, name: string) => encodeURIComponent(PARAMS[name]!));
        expect(request!.url.pathname).toBe(`/api/public/v1${expectedPath}`);
        if (body !== undefined) expect(request!.body).toEqual(body);
        else expect(request!.body).toBeUndefined();
        for (const name of request!.url.searchParams.keys()) sentQuery.add(name);
        expect(result).toEqual(unwrapped(op.operationId, example));
      }

      const declared = (op.parameters ?? []).filter((p) => p.in === 'query').map((p) => p.name).sort();
      expect([...sentQuery].sort()).toEqual(declared);
    });
  }
});
