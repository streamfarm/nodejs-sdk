import {
  ConnectionError,
  NotFoundError,
  RateLimitError,
  ServerError,
  StreamFarmError,
  TimeoutError,
  apiErrorFor,
  type ApiError,
  type RateLimit,
} from './errors.js';
import { VERSION } from './version.js';

export const DEFAULT_BASE_URL = 'https://api.streamfarm.ru/api/public/v1';
export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_RETRIES = 2;
/** A 429 asking to wait longer than this is thrown at once instead of waited out. */
export const MAX_RETRY_AFTER_SEC = 60;

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** What every request reports when its answer comes: for logs and metrics. */
export interface ResponseInfo {
  method: HttpMethod;
  /** The path under the base URL, without the query. */
  path: string;
  status: number;
  /** 0 for the first try, 1 for the first retry, … */
  attempt: number;
  durationMs: number;
  correlationId: string | null;
  rateLimit: RateLimit | null;
}

export interface ClientOptions {
  /** The API key, `sf_…`. By default STREAMFARM_API_KEY from the environment. */
  apiKey?: string;
  /** By default https://api.streamfarm.ru/api/public/v1; a local stack: http://localhost:3001/api/public/v1. */
  baseUrl?: string;
  /** Milliseconds a request may take, its answer read included; 0 for none. 30 000 by default. */
  timeout?: number;
  /** How many times a failed request is retried (see README, «Повторы»). 2 by default. */
  maxRetries?: number;
  /** A fetch of your own: a proxy, a test double, another runtime's. */
  fetch?: typeof fetch;
  /** Added to the User-Agent, e.g. `my-bot/1.2`. */
  userAgent?: string;
  /** Called on every answer, retries included. Errors it throws are ignored. */
  onResponse?: (info: ResponseInfo) => void;
}

/** Options of a single call, the last argument of every method. */
export interface RequestOptions {
  /** Aborts the call: it then rejects with the signal's reason. */
  signal?: AbortSignal;
  /** This call's timeout in milliseconds, instead of the client's. */
  timeout?: number;
  /** This call's retries, instead of the client's. */
  maxRetries?: number;
}

export type QueryValue = string | number | boolean | Date | readonly string[] | null | undefined;

export interface RequestSpec {
  method: HttpMethod;
  /** Under the base URL, starting with `/`; ids already encoded. */
  path: string;
  query?: Record<string, QueryValue>;
  /** Sent as JSON; undefined: no body. */
  body?: unknown;
  /**
   * A DELETE answered with 204: a 404 on a retry after a try that got no
   * answer means that try deleted it, so the call is done.
   */
  goneIsDone?: boolean;
}

// Methods whose request may be repeated after a failure without doing twice
// what it does: a POST or PATCH that failed on the server may have shown the
// ad or banned the author already.
const IDEMPOTENT = new Set<HttpMethod>(['GET', 'PUT', 'DELETE']);
// 502s worth another try: something didn't answer. Not the platforms'
// refusals and quotas: another try gets the same answer.
const RETRYABLE_502 = new Set(['core_unavailable', 'platform_unavailable', 'studio_server_unavailable', 'http_error']);

/** The client's transport: one fetch per try, retries, timeouts and errors. */
export class Transport {
  readonly baseUrl: string;
  // A true private field: console.log, util.inspect and JSON.stringify of the
  // client don't show it (a TypeScript `private` would be a plain property).
  readonly #authorization: string;
  readonly #apiKey: string;
  private readonly timeout: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: (input: string, init: RequestInit) => Promise<Response>;
  private readonly userAgent: string;
  private readonly onResponse: ((info: ResponseInfo) => void) | undefined;

  constructor(options: ClientOptions) {
    const apiKey = options.apiKey ?? envApiKey();
    if (!apiKey) {
      throw new StreamFarmError('No API key: pass `apiKey` or set STREAMFARM_API_KEY');
    }
    // Printable ASCII only: anything else can't go into a header, and fetch
    // would put the whole key into its error.
    if (!/^[\x21-\x7e]+$/.test(apiKey)) throw new StreamFarmError('The API key must be printable ASCII without spaces: sf_…');
    this.#apiKey = apiKey;
    this.#authorization = `Bearer ${apiKey}`;

    const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    try {
      new URL(baseUrl);
    } catch {
      throw new StreamFarmError(`baseUrl isn't a URL: ${baseUrl}`);
    }
    this.baseUrl = baseUrl;

    this.timeout = nonNegative(options.timeout, DEFAULT_TIMEOUT_MS, 'timeout');
    this.maxRetries = nonNegative(options.maxRetries, DEFAULT_MAX_RETRIES, 'maxRetries');
    const fetchImpl = options.fetch ?? globalThis.fetch;
    if (typeof fetchImpl !== 'function') {
      throw new StreamFarmError('No fetch in this runtime: pass `fetch` (Node 20+ has one)');
    }
    // Called on its own, not as the transport's method: a browser's or a
    // Worker's fetch throws "Illegal invocation" with another `this`.
    this.fetchImpl = (input, init) => fetchImpl(input, init);
    if (options.userAgent !== undefined && !/^[\x20-\x7e]*$/.test(options.userAgent)) {
      throw new StreamFarmError('userAgent must be printable ASCII');
    }
    this.userAgent = [`streamfarm-node/${VERSION}`, options.userAgent].filter(Boolean).join(' ');
    this.onResponse = options.onResponse;
  }

  async request<T>(spec: RequestSpec, options: RequestOptions = {}): Promise<T> {
    const maxRetries = nonNegative(options.maxRetries, this.maxRetries, 'maxRetries');
    let unanswered = false;
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once<T>(spec, options, attempt);
      } catch (error) {
        if (spec.goneIsDone && unanswered && error instanceof NotFoundError) return undefined as T;
        unanswered ||= error instanceof ConnectionError;
        const wait = attempt < maxRetries ? retryDelay(error, spec.method, attempt) : null;
        if (wait === null) throw error;
        await sleep(wait, options.signal);
      }
    }
  }

  private async once<T>(spec: RequestSpec, options: RequestOptions, attempt: number): Promise<T> {
    const url = this.baseUrl + spec.path + queryString(spec.query);
    const headers: Record<string, string> = {
      Authorization: this.#authorization,
      Accept: 'application/json',
      'User-Agent': this.userAgent,
    };
    let body: string | undefined;
    if (spec.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(spec.body);
    }

    const timeout = nonNegative(options.timeout, this.timeout, 'timeout');
    const abort = abortWithin(options.signal, timeout);
    const started = Date.now();
    try {
      let res: Response;
      try {
        res = await this.fetchImpl(url, { method: spec.method, headers, body, signal: abort.signal });
      } catch (error) {
        throw this.#redacted(abort.failure(error, spec));
      }

      const correlationId = res.headers.get('x-correlation-id');
      const rateLimit = readRateLimit(res.headers);
      let text: string;
      try {
        text = await res.text();
      } catch (error) {
        throw this.#redacted(abort.failure(error, spec));
      }
      this.report({
        method: spec.method, path: spec.path, status: res.status, attempt, durationMs: Date.now() - started, correlationId, rateLimit,
      });

      const context = { method: spec.method, path: spec.path, correlationId, rateLimit };
      if (!res.ok) throw errorFromAnswer(res, text, context);
      if (res.status === 204 || text === '') return undefined as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        throw apiErrorFor({ status: res.status, code: 'http_error', message: 'The answer is not JSON', ...context });
      }
    } finally {
      abort.dispose();
    }
  }

  /** An error of ours with the key taken out of its message, should a runtime's error have quoted it. */
  #redacted(error: unknown): unknown {
    if (error instanceof StreamFarmError && error.message.includes(this.#apiKey)) {
      error.message = error.message.split(this.#apiKey).join('sf_…');
    }
    return error;
  }

  private report(info: ResponseInfo): void {
    if (!this.onResponse) return;
    try {
      this.onResponse(info);
    } catch {
      // A logging hook must not break the request.
    }
  }
}

function envApiKey(): string | undefined {
  // Not every runtime has process (Cloudflare Workers, browsers).
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return env?.STREAMFARM_API_KEY || undefined;
}

function nonNegative(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < 0) throw new StreamFarmError(`${name} must be a number ≥ 0`);
  return value;
}

export function queryString(query: Record<string, QueryValue> | undefined): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    if (value instanceof Date) params.set(name, value.toISOString());
    else if (Array.isArray(value)) {
      if (value.length) params.set(name, value.join(','));
    } else params.set(name, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

function readRateLimit(headers: Headers): RateLimit | null {
  const limit = headers.get('x-ratelimit-limit');
  if (limit === null) return null;
  return {
    limit: Number(limit),
    remaining: Number(headers.get('x-ratelimit-remaining') ?? 0),
    resetSec: Number(headers.get('x-ratelimit-reset') ?? 0),
  };
}

/** Seconds from Retry-After: a number of seconds or an HTTP date. */
function retryAfterSec(headers: Headers): number | null {
  const value = headers.get('retry-after');
  if (value === null || value.trim() === '') return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

function errorFromAnswer(
  res: Response,
  text: string,
  context: { method: HttpMethod; path: string; correlationId: string | null; rateLimit: RateLimit | null },
): ApiError {
  let code = 'http_error';
  let message = `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`;
  let details: unknown;
  try {
    const parsed = JSON.parse(text) as { error?: { code?: unknown; message?: unknown; details?: unknown } };
    if (parsed?.error && typeof parsed.error.code === 'string') {
      code = parsed.error.code;
      if (typeof parsed.error.message === 'string') message = parsed.error.message;
      details = parsed.error.details;
    }
  } catch {
    // Not the API's JSON: a proxy's page. The status says enough.
  }
  return apiErrorFor({ status: res.status, code, message, details, ...context, retryAfter: retryAfterSec(res.headers) });
}

/** How long to wait before retrying after `error`; null: don't retry. */
function retryDelay(error: unknown, method: HttpMethod, attempt: number): number | null {
  // Over the limit, the API refused before doing anything: any method may go again.
  if (error instanceof RateLimitError) {
    const seconds = error.retryAfter ?? 1;
    if (seconds > MAX_RETRY_AFTER_SEC) return null;
    return seconds * 1000 + Math.random() * 250;
  }
  if (!IDEMPOTENT.has(method)) return null;
  const retryable = error instanceof ConnectionError
    || (error instanceof ServerError
      && (error.status === 503 || error.status === 504 || (error.status === 502 && RETRYABLE_502.has(error.code))));
  if (!retryable) return null;
  const base = Math.min(8000, 500 * 2 ** attempt);
  return base * (0.75 + Math.random() * 0.5);
}

/** An AbortSignal for one try: the caller's signal or the timeout, whichever comes first. */
function abortWithin(signal: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = timeoutMs > 0
    ? setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs)
    : undefined;
  const onAbort = () => controller.abort(signal?.reason);
  if (signal?.aborted) controller.abort(signal.reason);
  else signal?.addEventListener('abort', onAbort, { once: true });

  return {
    signal: controller.signal,
    /** What to throw for an error of fetch or of reading the answer. */
    failure(error: unknown, spec: RequestSpec): unknown {
      if (timedOut) return new TimeoutError(`No answer within ${timeoutMs} ms (${spec.method} ${spec.path})`, { cause: error });
      // The caller aborted: their reason, as fetch does.
      if (signal?.aborted) return signal.reason;
      return new ConnectionError(`The request failed: ${(error as Error)?.message ?? error} (${spec.method} ${spec.path})`, { cause: error });
    },
    dispose() {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    },
  };
}

/** Waits `ms`, or rejects with the signal's reason once it aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * A path segment from an id: required, and encoded (a studio participant's
 * identity is free text). `.` and `..` are refused: URLs resolve them, so
 * `ads.delete(streamId, '..')` would become a DELETE of the stream.
 */
export function segment(value: string, name: string): string {
  if (typeof value !== 'string' || value === '') throw new StreamFarmError(`${name} is required`);
  if (value === '.' || value === '..') throw new StreamFarmError(`${name} can't be "${value}"`);
  return encodeURIComponent(value);
}
