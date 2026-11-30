import { Transport, type ClientOptions, type HttpMethod, type QueryValue, type RequestOptions } from './http.js';
import { Account, Broadcasts, Connections, Regions, Stats } from './resources/account.js';
import { AdOverlay, Ads } from './resources/ads.js';
import { Comments } from './resources/comments.js';
import { Platforms } from './resources/platforms.js';
import { Streams } from './resources/streams.js';
import { Studio } from './resources/studio.js';
import type { ApiKeyInfo } from './types.js';

/**
 * The StreamFarm public API client.
 *
 * ```ts
 * const sf = new StreamFarm(); // the key from STREAMFARM_API_KEY
 * const streams = await sf.streams.list();
 * ```
 */
export class StreamFarm {
  readonly streams: Streams;
  readonly platforms: Platforms;
  readonly ads: Ads;
  readonly overlay: AdOverlay;
  readonly comments: Comments;
  readonly studio: Studio;
  readonly regions: Regions;
  readonly connections: Connections;
  readonly stats: Stats;
  readonly broadcasts: Broadcasts;
  readonly account: Account;

  private readonly transport: Transport;

  constructor(options: ClientOptions = {}) {
    this.transport = new Transport(options);
    this.streams = new Streams(this.transport);
    this.platforms = new Platforms(this.transport);
    this.ads = new Ads(this.transport);
    this.overlay = new AdOverlay(this.transport);
    this.comments = new Comments(this.transport);
    this.studio = new Studio(this.transport);
    this.regions = new Regions(this.transport);
    this.connections = new Connections(this.transport);
    this.stats = new Stats(this.transport);
    this.broadcasts = new Broadcasts(this.transport);
    this.account = new Account(this.transport);
  }

  /** The API's base URL the client works with. */
  get baseUrl(): string {
    return this.transport.baseUrl;
  }

  /** The key the client works with: its name, scopes, streams and expiry. Any key may read it. */
  async keyInfo(options?: RequestOptions): Promise<ApiKeyInfo> {
    return (await this.transport.request<{ key: ApiKeyInfo }>({ method: 'GET', path: '/' }, options)).key;
  }

  /**
   * Any request to the API, for what this version of the SDK doesn't know
   * yet: the answer as the API sends it, with the SDK's key, retries and
   * errors. `path` is under the base URL: `/streams/<id>/…`.
   */
  request<T = unknown>(
    method: HttpMethod,
    path: string,
    init: { query?: Record<string, QueryValue>; body?: unknown } = {},
    options?: RequestOptions,
  ): Promise<T> {
    const normalized = path.startsWith('/') ? path : `/${path}`;
    return this.transport.request<T>({ method, path: normalized, query: init.query, body: init.body }, options);
  }
}
