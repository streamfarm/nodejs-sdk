import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  AuthenticationError,
  ConflictError,
  ConnectionError,
  NotFoundError,
  PermissionError,
  RateLimitError,
  ServerError,
  StreamFarm,
  StreamFarmError,
  TimeoutError,
  VERSION,
  ValidationError,
  type ResponseInfo,
} from '../src/index.js';
import { API_KEY, BASE_URL, apiError, client, fakeFetch, json } from './helpers.js';

const S = '7f3c9a1e-2b4d-4e6f-8a0b-1c2d3e4f5a6b';
// Retries wait 0.5 s, 1 s, …: these tests skip the waits.
const noWait = { maxRetries: 2 } as const;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Runs `promise` with fake timers advancing until it settles. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  let done = false;
  const tracked = promise.finally(() => {
    done = true;
  });
  // Handled here at once: the rejection comes while the timers advance.
  tracked.catch(() => {});
  while (!done) await vi.advanceTimersByTimeAsync(1000);
  return tracked;
}

describe('requests', () => {
  it('sends the key, JSON and the SDK in the User-Agent', async () => {
    const { fetch, requests } = fakeFetch(json({ item: { uuid: S } }, 201));
    await client(fetch, { userAgent: 'my-bot/1.2' }).streams.create({ name: 'Эфир', regionUuid: S });

    const [request] = requests;
    expect(request!.method).toBe('POST');
    expect(request!.url.href).toBe(`${BASE_URL}/streams`);
    expect(request!.headers.get('authorization')).toBe(`Bearer ${API_KEY}`);
    expect(request!.headers.get('accept')).toBe('application/json');
    expect(request!.headers.get('content-type')).toBe('application/json');
    expect(request!.headers.get('user-agent')).toBe(`streamfarm-node/${VERSION} my-bot/1.2`);
    expect(request!.body).toEqual({ name: 'Эфир', regionUuid: S });
  });

  it('sends no body and no Content-Type without one', async () => {
    const { fetch, requests } = fakeFetch(json({ item: {} }));
    await client(fetch).platforms.enable(S, S);
    expect(requests[0]!.body).toBeUndefined();
    expect(requests[0]!.headers.get('content-type')).toBeNull();
  });

  it('builds the query: dates as ISO, lists with commas, nothing for undefined', async () => {
    const { fetch, requests } = fakeFetch(json({ items: [] }));
    await client(fetch).comments.list(S, { since: new Date('2026-11-30T10:00:00+06:00'), platformTypes: ['twitch', 'vk'] });
    expect(requests[0]!.url.search).toBe('?since=2026-11-30T04%3A00%3A00.000Z&platformType=twitch%2Cvk');

    await client(fetch).comments.list(S, { platformTypes: [] });
    expect(requests[1]!.url.search).toBe('');
  });

  it('encodes ids into the path and refuses an empty one', async () => {
    const { fetch, requests } = fakeFetch(json(null, 204));
    await client(fetch).studio.removeParticipant(S, 'guest/1?x');
    expect(requests[0]!.url.pathname).toBe(`/api/public/v1/streams/${S}/studio/participants/guest%2F1%3Fx`);

    // An empty id would turn `GET /streams/{id}` into the list.
    await expect(client(fetch).streams.get('')).rejects.toThrow('streamId is required');
    // URLs resolve `..`: deleting the ad `..` would delete the stream.
    await expect(client(fetch).ads.delete(S, '..')).rejects.toThrow("adId can't be \"..\"");
    await expect(client(fetch).platforms.delete(S, '.')).rejects.toThrow("platformId can't be \".\"");
    await expect(client(fetch).studio.removeParticipant(S, '..')).rejects.toThrow('identity');
    expect(requests).toHaveLength(1);
    // Dots inside an id are just characters.
    await client(fetch).studio.removeParticipant(S, '...');
    expect(requests[1]!.url.pathname).toBe(`/api/public/v1/streams/${S}/studio/participants/...`);
  });

  it('gives undefined for 204', async () => {
    const { fetch } = fakeFetch(json(null, 204));
    await expect(client(fetch).streams.delete(S)).resolves.toBeUndefined();
  });

  it('bans with a JSON body even without a duration (the API reads no body as a ban for good)', async () => {
    const { fetch, requests } = fakeFetch(json(null, 204));
    await client(fetch).comments.ban(S, S);
    expect(requests[0]!.body).toEqual({});
    expect(requests[0]!.headers.get('content-type')).toBe('application/json');
  });

  it('calls fetch on its own, as browsers and Workers need', async () => {
    const { fetch: answer } = fakeFetch(json({ items: [] }));
    // A browser's fetch throws "Illegal invocation" when called with another `this`.
    const strict = function (this: unknown, input: string | URL | Request, init?: RequestInit) {
      if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
      return answer(input, init);
    } as typeof fetch;
    await expect(client(strict).regions.list()).resolves.toEqual([]);
  });

  it('takes a base URL with a slash at the end', async () => {
    const { fetch, requests } = fakeFetch(json({ items: [] }));
    await client(fetch, { baseUrl: `${BASE_URL}/` }).regions.list();
    expect(requests[0]!.url.href).toBe(`${BASE_URL}/regions`);
  });

  it('reaches any route with request()', async () => {
    const { fetch, requests } = fakeFetch(json({ item: { ok: true } }));
    const answer = await client(fetch).request('POST', 'streams/x/new-thing', { query: { a: 1 }, body: { b: 2 } });
    expect(answer).toEqual({ item: { ok: true } });
    expect(requests[0]!.url.href).toBe(`${BASE_URL}/streams/x/new-thing?a=1`);
    expect(requests[0]!.body).toEqual({ b: 2 });
  });
});

describe('the client', () => {
  it('takes the key from STREAMFARM_API_KEY', async () => {
    vi.stubEnv('STREAMFARM_API_KEY', API_KEY);
    const { fetch, requests } = fakeFetch(json({ items: [] }));
    await new StreamFarm({ baseUrl: BASE_URL, fetch }).regions.list();
    expect(requests[0]!.headers.get('authorization')).toBe(`Bearer ${API_KEY}`);
  });

  it('refuses to start without a key, with whitespace in it, or with a bad base URL', () => {
    vi.stubEnv('STREAMFARM_API_KEY', '');
    expect(() => new StreamFarm()).toThrow(StreamFarmError);
    expect(() => new StreamFarm({ apiKey: `${API_KEY}\n` })).toThrow('printable ASCII');
    expect(() => new StreamFarm({ apiKey: 'sf_\u0000x' })).toThrow('printable ASCII');
    // The README's placeholder, copied as it is.
    expect(() => new StreamFarm({ apiKey: 'sf_…' })).toThrow('printable ASCII');
    expect(() => new StreamFarm({ apiKey: API_KEY, userAgent: 'bot\r\nX-Evil: 1' })).toThrow('userAgent');
    expect(() => new StreamFarm({ apiKey: API_KEY, baseUrl: 'api.streamfarm.ru' })).toThrow('baseUrl');
    expect(() => new StreamFarm({ apiKey: API_KEY, timeout: -1 })).toThrow('timeout');
  });

  it('keeps the key out of console.log, JSON and error texts', async () => {
    const { inspect } = await import('node:util');
    const { fetch } = fakeFetch(new TypeError(`Headers.append: "Bearer ${API_KEY}" is an invalid header value`));
    const sf = client(fetch, { maxRetries: 0 });
    expect(inspect(sf, { depth: 10, showHidden: true })).not.toContain(API_KEY);
    expect(JSON.stringify(sf)).not.toContain(API_KEY);
    expect(inspect(sf.comments, { depth: 10 })).not.toContain(API_KEY);
    const error = (await sf.regions.list().catch((e: unknown) => e)) as Error;
    expect(error.message).not.toContain(API_KEY);
    expect(error.message).toContain('Bearer sf_…');
  });

  it('works against the production API by default', () => {
    expect(new StreamFarm({ apiKey: API_KEY }).baseUrl).toBe('https://api.streamfarm.ru/api/public/v1');
  });
});

describe('errors', () => {
  const cases: Array<[number, string, new (...args: never[]) => ApiError]> = [
    [400, 'bad_request', ValidationError],
    [401, 'unauthorized', AuthenticationError],
    [403, 'plan_limit', PermissionError],
    [404, 'not_found', NotFoundError],
    [409, 'stream_not_live', ConflictError],
    [422, 'ad_incomplete', ValidationError],
    [429, 'rate_limited', RateLimitError],
    [500, 'internal_error', ServerError],
    [502, 'platform_refused', ServerError],
  ];

  for (const [status, code, type] of cases) {
    it(`${status} ${code} → ${type.name}`, async () => {
      const { fetch } = fakeFetch(apiError(status, code, 'Refused', { 'Retry-After': '120' }, { limit: 'streams', max: 1, current: 1 }));
      const error = await client(fetch, { maxRetries: 0 }).streams.get(S).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(type);
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status, code, details: { limit: 'streams', max: 1, current: 1 }, correlationId: 'corr-1', method: 'GET', path: `/streams/${S}` });
      expect((error as Error).message).toBe(`${status} ${code}: Refused (GET /streams/${S})`);
      expect((error as Error).name).toBe(type.name);
    });
  }

  it('keeps the rate limit and Retry-After', async () => {
    const { fetch } = fakeFetch(apiError(429, 'rate_limited', 'slow down', {
      'Retry-After': '61', 'X-RateLimit-Limit': '120', 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '61',
    }));
    const error = await client(fetch).streams.get(S).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimitError);
    expect(error).toMatchObject({ retryAfter: 61, rateLimit: { limit: 120, remaining: 0, resetSec: 61 } });
  });

  it('reads an answer that is not the API JSON by its status', async () => {
    const { fetch } = fakeFetch(new Response('<html>Bad Gateway</html>', { status: 502, statusText: 'Bad Gateway' }));
    const error = await client(fetch, { maxRetries: 0 }).streams.get(S).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServerError);
    expect(error).toMatchObject({ status: 502, code: 'http_error', message: `502 http_error: HTTP 502 Bad Gateway (GET /streams/${S})` });
  });

  it('never puts the key into an error', async () => {
    const { fetch } = fakeFetch(apiError(401, 'unauthorized', 'The API key isn\'t valid'), new TypeError('fetch failed'));
    const sf = client(fetch, { maxRetries: 0 });
    for (const error of [await sf.regions.list().catch((e: Error) => e), await sf.regions.list().catch((e: Error) => e)]) {
      expect(String(error)).not.toContain(API_KEY);
      expect(JSON.stringify(error)).not.toContain(API_KEY);
    }
  });
});

describe('retries', () => {
  it('retries a 429 of any method after Retry-After', async () => {
    vi.useFakeTimers();
    const { fetch, requests } = fakeFetch(apiError(429, 'rate_limited', 'slow', { 'Retry-After': '3' }), json({ item: { uuid: S } }, 201));
    const stream = await settle(client(fetch, noWait).streams.create({ name: 'x', regionUuid: S }));
    expect(stream).toEqual({ uuid: S });
    expect(requests.map((r) => r.method)).toEqual(['POST', 'POST']);
  });

  it('throws a 429 asking to wait over a minute at once', async () => {
    const { fetch, requests } = fakeFetch(apiError(429, 'rate_limited', 'slow', { 'Retry-After': '120' }));
    await expect(client(fetch, noWait).regions.list()).rejects.toBeInstanceOf(RateLimitError);
    expect(requests).toHaveLength(1);
  });

  it('retries a GET when the media server or a platform did not answer, or the API restarts', async () => {
    vi.useFakeTimers();
    const { fetch, requests } = fakeFetch(
      apiError(502, 'core_unavailable'),
      new Response('Bad Gateway', { status: 502 }),
      json({ item: { uuid: S } }),
    );
    await expect(settle(client(fetch, noWait).streams.get(S))).resolves.toEqual({ uuid: S });
    expect(requests).toHaveLength(3);
  });

  it('retries a DELETE and a PUT after a dropped connection', async () => {
    vi.useFakeTimers();
    const { fetch, requests } = fakeFetch(new TypeError('fetch failed'), json(null, 204), new TypeError('socket hang up'), json({ item: {} }));
    await settle(client(fetch, noWait).platforms.delete(S, S));
    await settle(client(fetch, noWait).platforms.setDestination(S, S, { server: 'rtmp://a', key: 'k' }));
    expect(requests.map((r) => r.method)).toEqual(['DELETE', 'DELETE', 'PUT', 'PUT']);
  });

  it('takes a DELETE gone on a retry after no answer as done, and a 404 at once as not found', async () => {
    vi.useFakeTimers();
    const { fetch, requests } = fakeFetch(new TypeError('socket hang up'), apiError(404, 'not_found'));
    await expect(settle(client(fetch, noWait).streams.delete(S))).resolves.toBeUndefined();
    expect(requests).toHaveLength(2);

    const first = fakeFetch(apiError(404, 'not_found'));
    await expect(client(first.fetch, noWait).streams.delete(S)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('does not retry a POST or PATCH that failed on the server: it may have done its work', async () => {
    const { fetch, requests } = fakeFetch(apiError(502, 'core_unavailable'));
    await expect(client(fetch, noWait).overlay.show(S, { adUuid: S })).rejects.toBeInstanceOf(ServerError);
    await expect(client(fetch, noWait).streams.update(S, { name: 'x' })).rejects.toBeInstanceOf(ServerError);
    const dropped = fakeFetch(new TypeError('fetch failed'));
    await expect(client(dropped.fetch, noWait).comments.ban(S, S)).rejects.toBeInstanceOf(ConnectionError);
    expect(requests).toHaveLength(2);
    expect(dropped.requests).toHaveLength(1);
  });

  it('does not retry what another try would not change', async () => {
    const { fetch, requests } = fakeFetch(apiError(502, 'platform_quota_exceeded'), apiError(500, 'internal_error'), apiError(404, 'not_found'));
    const sf = client(fetch, noWait);
    await expect(sf.comments.delete(S, S)).rejects.toMatchObject({ code: 'platform_quota_exceeded' });
    await expect(sf.streams.get(S)).rejects.toMatchObject({ code: 'internal_error' });
    await expect(sf.streams.get(S)).rejects.toBeInstanceOf(NotFoundError);
    expect(requests).toHaveLength(3);
  });

  it('gives up after maxRetries, per client or per call', async () => {
    vi.useFakeTimers();
    const { fetch, requests } = fakeFetch(apiError(503, 'http_error'));
    await expect(settle(client(fetch, { maxRetries: 3 }).regions.list())).rejects.toBeInstanceOf(ServerError);
    expect(requests).toHaveLength(4);
    await expect(client(fetch, { maxRetries: 3 }).regions.list({ maxRetries: 0 })).rejects.toBeInstanceOf(ServerError);
    expect(requests).toHaveLength(5);
  });
});

describe('timeouts and aborts', () => {
  /** A fetch that never answers, until its signal aborts. */
  const hanging = (async (_url: string, init?: RequestInit) => new Promise((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal!.reason ?? new DOMException('aborted', 'AbortError')));
  })) as unknown as typeof fetch;

  it('throws TimeoutError when no answer comes in time', async () => {
    const error = await client(hanging, { timeout: 20, maxRetries: 0 }).regions.list().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TimeoutError);
    expect(error).toBeInstanceOf(ConnectionError);
    expect((error as Error).message).toBe('No answer within 20 ms (GET /regions)');
  });

  it('takes a timeout per call', async () => {
    const error = await client(hanging, { timeout: 60_000, maxRetries: 0 }).regions.list({ timeout: 10 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TimeoutError);
  });

  it('rejects with the signal reason when the caller aborts, without retrying', async () => {
    const controller = new AbortController();
    const calls: number[] = [];
    const counting = ((url: string, init?: RequestInit) => {
      calls.push(1);
      return (hanging as unknown as (u: string, i?: RequestInit) => Promise<Response>)(url, init);
    }) as unknown as typeof fetch;
    const promise = client(counting, { maxRetries: 2 }).regions.list({ signal: controller.signal });
    controller.abort(new Error('stop'));
    await expect(promise).rejects.toThrow('stop');
    expect(calls).toHaveLength(1);
  });
});

describe('onResponse', () => {
  it('reports every answer, retries included, and survives a hook that throws', async () => {
    vi.useFakeTimers();
    const seen: ResponseInfo[] = [];
    const { fetch } = fakeFetch(
      apiError(503, 'http_error'),
      json({ items: [] }, 200, { 'X-RateLimit-Limit': '120', 'X-RateLimit-Remaining': '119', 'X-RateLimit-Reset': '60' }),
    );
    const sf = client(fetch, {
      onResponse: (info) => {
        seen.push(info);
        throw new Error('a broken logger');
      },
    });
    await expect(settle(sf.regions.list())).resolves.toEqual([]);
    expect(seen.map(({ status, attempt, path, method }) => ({ status, attempt, path, method }))).toEqual([
      { status: 503, attempt: 0, path: '/regions', method: 'GET' },
      { status: 200, attempt: 1, path: '/regions', method: 'GET' },
    ]);
    expect(seen[1]).toMatchObject({ correlationId: 'corr-1', rateLimit: { limit: 120, remaining: 119, resetSec: 60 } });
  });
});
