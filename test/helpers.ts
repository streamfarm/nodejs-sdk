import { StreamFarm } from '../src/index.js';
import type { ClientOptions } from '../src/index.js';

export const API_KEY = 'sf_TESTKEY00001_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ';
export const BASE_URL = 'https://api.test/api/public/v1';

/** A request the client made, as the fake fetch saw it. */
export interface SeenRequest {
  method: string;
  url: URL;
  /** The path under BASE_URL. */
  path: string;
  headers: Headers;
  body: unknown;
}

export type Reply = Response | Error | ((request: SeenRequest) => Response | Error | Promise<Response | Error>);

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'X-Correlation-Id': 'corr-1', ...headers },
  });
}

export function apiError(status: number, code: string, message = 'refused', headers: Record<string, string> = {}, details?: unknown): Response {
  return json({ error: { code, message, ...(details === undefined ? {} : { details }) } }, status, headers);
}

/**
 * A fetch that answers from `replies` in turn (the last one again once they
 * run out) and keeps every request it got.
 */
export function fakeFetch(...replies: Reply[]) {
  const requests: SeenRequest[] = [];
  let next = 0;
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const text = typeof init?.body === 'string' ? init.body : undefined;
    const request: SeenRequest = {
      method: init?.method ?? 'GET',
      url,
      path: url.pathname.replace(new URL(BASE_URL).pathname, ''),
      headers,
      body: text === undefined ? undefined : JSON.parse(text),
    };
    requests.push(request);
    if (init?.signal?.aborted) throw init.signal.reason;
    const reply = replies[Math.min(next++, replies.length - 1)];
    const result = typeof reply === 'function' ? await reply(request) : reply;
    if (result instanceof Error) throw result;
    if (!result) throw new Error('fakeFetch: no reply');
    return result.clone();
  };
  return { fetch: fetch as typeof globalThis.fetch, requests };
}

export function client(fetch: typeof globalThis.fetch, options: ClientOptions = {}): StreamFarm {
  return new StreamFarm({ apiKey: API_KEY, baseUrl: BASE_URL, fetch, ...options });
}
