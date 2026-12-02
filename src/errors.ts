/**
 * What the SDK throws. Everything is a StreamFarmError:
 *
 * - ApiError and its subclasses: the API answered with an error. The class
 *   follows the HTTP status, `code` says exactly why (see ErrorCode);
 * - ConnectionError and TimeoutError: no answer came;
 * - WaitTimeoutError: a waiting helper (`streams.waitUntilLive`) gave up.
 */

/** The `error.code`s the API answers with (its documentation lists them). New ones may come: compare, don't switch exhaustively. */
export type ErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'insufficient_scope'
  | 'forbidden'
  | 'account_blocked'
  | 'not_found'
  | 'conflict'
  | 'connection_required'
  | 'stream_not_live'
  | 'stream_not_deployed'
  | 'stream_not_transcoded'
  | 'paid_promotion_off'
  | 'ad_on_air'
  | 'plan_limit'
  | 'ad_incomplete'
  | 'ad_text_too_long'
  | 'rate_limited'
  | 'internal_error'
  | 'not_supported'
  | 'core_unavailable'
  | 'platform_quota_exceeded'
  | 'platform_reconnect_required'
  | 'platform_rate_limited'
  | 'platform_refused'
  | 'platform_unavailable'
  | 'studio_unavailable'
  | 'invite_limit'
  | 'studio_server_unavailable'
  // An answer that isn't the API's JSON error (a proxy's page, say).
  | 'http_error'
  | (string & {});

/** The key's request limit, from the answer's X-RateLimit-* headers. */
export interface RateLimit {
  /** Requests a minute the key may make. */
  limit: number;
  /** Requests left in this minute. */
  remaining: number;
  /** Seconds until the minute starts over. */
  resetSec: number;
}

export class StreamFarmError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = new.target.name;
  }
}

export interface ApiErrorInit {
  status: number;
  code: ErrorCode;
  message: string;
  details?: unknown;
  method: string;
  path: string;
  correlationId: string | null;
  rateLimit: RateLimit | null;
  retryAfter?: number | null;
}

/** The API answered with an error: `{ error: { code, message, details? } }`. */
export class ApiError extends StreamFarmError {
  /** The HTTP status. */
  readonly status: number;
  /** Why: `plan_limit`, `insufficient_scope`, … */
  readonly code: ErrorCode;
  /** More about it, by code: `{ required }` for `insufficient_scope`, `{ limit, max, current, plan }` for `plan_limit`, … */
  readonly details: unknown;
  /** The request: method and path under the API's base URL. */
  readonly method: string;
  readonly path: string;
  /** X-Correlation-Id of the answer: name it when you write to support. */
  readonly correlationId: string | null;
  readonly rateLimit: RateLimit | null;

  constructor(init: ApiErrorInit) {
    super(`${init.status} ${init.code}: ${init.message} (${init.method} ${init.path})`);
    this.status = init.status;
    this.code = init.code;
    this.details = init.details;
    this.method = init.method;
    this.path = init.path;
    this.correlationId = init.correlationId;
    this.rateLimit = init.rateLimit;
  }
}

/** 401: no key, or it is wrong, revoked or expired. */
export class AuthenticationError extends ApiError {}

/** 403: the key lacks a scope (`insufficient_scope`), may not make streams (`forbidden`), or the tariff doesn't allow it (`plan_limit`). */
export class PermissionError extends ApiError {}

/** 404: there is no such object, or it is outside the key's streams. */
export class NotFoundError extends ApiError {}

/** 409: the state doesn't allow it now (`stream_not_live`, `connection_required`, `ad_on_air`, …). */
export class ConflictError extends ApiError {}

/** 400 and 422: the request was refused as it is (`bad_request`, `ad_incomplete`, `not_supported`, …). */
export class ValidationError extends ApiError {}

/** 429: over the key's request limit. */
export class RateLimitError extends ApiError {
  /** Seconds to wait before trying again, from Retry-After. */
  readonly retryAfter: number | null;

  constructor(init: ApiErrorInit) {
    super(init);
    this.retryAfter = init.retryAfter ?? null;
  }
}

/** 5xx: the API, the region's media server, the studio's room server or a platform failed. */
export class ServerError extends ApiError {}

/** No answer: DNS, TLS, the connection dropped. `cause` holds what fetch threw. */
export class ConnectionError extends StreamFarmError {}

/** No answer within the request's timeout. */
export class TimeoutError extends ConnectionError {}

/** A waiting helper ran out of time (`streams.waitUntilLive`). */
export class WaitTimeoutError extends StreamFarmError {}

/** The ApiError subclass for an HTTP status. */
export function apiErrorFor(init: ApiErrorInit): ApiError {
  const { status } = init;
  if (status === 401) return new AuthenticationError(init);
  if (status === 403) return new PermissionError(init);
  if (status === 404) return new NotFoundError(init);
  if (status === 409) return new ConflictError(init);
  if (status === 400 || status === 422) return new ValidationError(init);
  if (status === 429) return new RateLimitError(init);
  if (status >= 500) return new ServerError(init);
  return new ApiError(init);
}
