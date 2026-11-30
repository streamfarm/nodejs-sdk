import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PermissionError, VERSION, WaitTimeoutError } from '../src/index.js';
import { apiError, client, fakeFetch, json } from './helpers.js';

const S = '7f3c9a1e-2b4d-4e6f-8a0b-1c2d3e4f5a6b';
const page = (uuids: string[], pageNo: number, pages: number) =>
  json({ items: uuids.map((uuid) => ({ uuid })), pagination: { page: pageNo, size: 2, total: pages * 2, pages } });

describe('all(): every item, page after page', () => {
  it('reads until the last page and gives an item met twice once', async () => {
    // A stream made while reading pushes b onto page 2 as well.
    const { fetch, requests } = fakeFetch(page(['a', 'b'], 1, 3), page(['b', 'c'], 2, 3), page(['d'], 3, 3));
    const seen: string[] = [];
    for await (const stream of client(fetch).streams.all({ size: 2, search: 'x' })) seen.push(stream.uuid);
    expect(seen).toEqual(['a', 'b', 'c', 'd']);
    expect(requests.map((r) => r.url.search)).toEqual(['?page=1&size=2&search=x', '?page=2&size=2&search=x', '?page=3&size=2&search=x']);
  });

  it('stops at an empty page, and reads nothing more once you break out', async () => {
    const empty = fakeFetch(page([], 1, 0));
    for await (const _ of client(empty.fetch).broadcasts.all()) throw new Error('no items expected');
    expect(empty.requests).toHaveLength(1);

    const { fetch, requests } = fakeFetch(page(['a', 'b'], 1, 5));
    for await (const payment of client(fetch).account.allPayments()) if (payment.uuid === 'a') break;
    expect(requests).toHaveLength(1);
  });
});

describe('streams.waitUntilLive', () => {
  it('returns the stream once it is live', async () => {
    const { fetch, requests } = fakeFetch(json({ item: { uuid: S, live: false } }), json({ item: { uuid: S, live: true } }));
    await expect(client(fetch).streams.waitUntilLive(S, { interval: 1 })).resolves.toEqual({ uuid: S, live: true });
    expect(requests).toHaveLength(2);
  });

  it('looks again after no answer or a server error, and keeps to its timeout', async () => {
    const { fetch, requests } = fakeFetch(
      new TypeError('fetch failed'),
      apiError(503, 'http_error'),
      json({ item: { uuid: S, live: true } }),
    );
    await expect(client(fetch).streams.waitUntilLive(S, { interval: 1 })).resolves.toEqual({ uuid: S, live: true });
    // One request a look: the wait does its own retrying.
    expect(requests).toHaveLength(3);

    const denied = fakeFetch(apiError(403, 'insufficient_scope'));
    await expect(client(denied.fetch).streams.waitUntilLive(S, { interval: 1 })).rejects.toBeInstanceOf(PermissionError);
  });

  it('throws WaitTimeoutError when it is not live in time', async () => {
    const { fetch } = fakeFetch(json({ item: { uuid: S, live: false } }));
    await expect(client(fetch).streams.waitUntilLive(S, { interval: 5, timeout: 20 })).rejects.toBeInstanceOf(WaitTimeoutError);
  });
});

describe('the version', () => {
  it('is the package version (sent in the User-Agent)', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    expect(VERSION).toBe(pkg.version);
  });
});
