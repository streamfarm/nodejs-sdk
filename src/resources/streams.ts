import { ConnectionError, RateLimitError, ServerError, WaitTimeoutError } from '../errors.js';
import { segment, sleep, type RequestOptions } from '../http.js';
import { paginate } from '../pagination.js';
import type {
  Credentials,
  ObsProfile,
  ObsProfileFiles,
  ObsProfileListParams,
  ObsProfileParams,
  ObsProfileTier,
  Page,
  Stream,
  StreamCreateParams,
  StreamListParams,
  StreamUpdateParams,
} from '../types.js';
import { Resource } from './base.js';

export interface WaitUntilLiveOptions {
  /** How long to wait, ms; 5 minutes by default. */
  timeout?: number;
  /** How often to look, ms; 5 seconds by default. */
  interval?: number;
  signal?: AbortSignal;
}

/** The account's streams. */
export class Streams extends Resource {
  /** A page of the streams the key reaches, newest first (`streams:read`). */
  async list(params: StreamListParams = {}, options?: RequestOptions): Promise<Page<Stream>> {
    const { page, size, search } = params;
    return this.transport.request({ method: 'GET', path: '/streams', query: { page, size, search } }, options);
  }

  /** Every stream the key reaches, page after page: `for await (const stream of sf.streams.all())`. */
  all(params: Omit<StreamListParams, 'page'> = {}, options?: RequestOptions): AsyncGenerator<Stream, void, undefined> {
    return paginate((page) => this.list({ ...params, page }, options));
  }

  /** Makes a stream (`streams:write`; not with a key limited to some streams). */
  async create(params: StreamCreateParams, options?: RequestOptions): Promise<Stream> {
    return this.item({ method: 'POST', path: '/streams', body: params }, options);
  }

  /** The stream: settings, whether it is live, its limits and figures (`streams:read`). */
  async get(streamId: string, options?: RequestOptions): Promise<Stream> {
    return this.item({ method: 'GET', path: `/streams/${segment(streamId, 'streamId')}` }, options);
  }

  /** Changes the given fields only (`streams:write`). The region doesn't change. */
  async update(streamId: string, params: StreamUpdateParams, options?: RequestOptions): Promise<Stream> {
    return this.item({ method: 'PATCH', path: `/streams/${segment(streamId, 'streamId')}`, body: params }, options);
  }

  /** Deletes the stream, stopping its broadcast (`streams:write`). */
  async delete(streamId: string, options?: RequestOptions): Promise<void> {
    return this.none({ method: 'DELETE', path: `/streams/${segment(streamId, 'streamId')}` }, options);
  }

  /** Makes a stream frozen past the tariff's the active one (`streams:write`). */
  async activate(streamId: string, options?: RequestOptions): Promise<Stream> {
    return this.item({ method: 'POST', path: `/streams/${segment(streamId, 'streamId')}/activate` }, options);
  }

  /**
   * What an encoder publishes with: the RTMP server and key, and WHIP's
   * address and token (`streams:credentials`). With them one broadcasts as
   * the owner: keep them secret.
   */
  async credentials(streamId: string, options?: RequestOptions): Promise<Credentials> {
    return this.item({ method: 'GET', path: `/streams/${segment(streamId, 'streamId')}/credentials` }, options);
  }

  /**
   * «Сменить ключ»: a new key for a stream whose key got out, returned as
   * credentials() gives it (`streams:credentials` and `streams:write`). The
   * old key stops working at once and a broadcast on air with it stops; the
   * server, WHIP address and player stay the same.
   */
  async regenerateCredentials(streamId: string, options?: RequestOptions): Promise<Credentials> {
    return this.item({ method: 'POST', path: `/streams/${segment(streamId, 'streamId')}/credentials/regenerate` }, options);
  }

  /**
   * The ready-made OBS profile's tiers for the stream: what each sends and
   * the upload speed it needs, already fitted to the account's tariff and the
   * stream's platforms (`streams:read`). A tier equal to a slower one is left out.
   */
  async obsProfiles(streamId: string, params: ObsProfileListParams = {}, options?: RequestOptions): Promise<ObsProfile[]> {
    return this.items({ method: 'GET', path: `/streams/${segment(streamId, 'streamId')}/obs-profiles`, query: { orientation: params.orientation } }, options);
  }

  /**
   * A tier's ready-made OBS profile with its files: write `files` into a
   * folder named `folder` and import that folder in OBS («Profile» →
   * «Import»). `streams:read`; with `withKey: true` also
   * `streams:credentials`. A tier obsProfiles() doesn't list is a NotFoundError.
   */
  async obsProfile(streamId: string, tier: ObsProfileTier, params: ObsProfileParams = {}, options?: RequestOptions): Promise<ObsProfileFiles> {
    const { orientation, encoder, withKey, lang } = params;
    return this.item(
      { method: 'GET', path: `/streams/${segment(streamId, 'streamId')}/obs-profiles/${segment(tier, 'tier')}`, query: { orientation, encoder, withKey, lang } },
      options,
    );
  }

  /**
   * Waits until the encoder publishes to the stream (`live`) and returns
   * it; WaitTimeoutError if it doesn't in time (`streams:read`). No answer,
   * a server error or the request limit don't end the wait: it looks again.
   */
  async waitUntilLive(streamId: string, options: WaitUntilLiveOptions = {}): Promise<Stream> {
    const { timeout = 300_000, interval = 5_000, signal } = options;
    const deadline = Date.now() + timeout;
    for (;;) {
      const left = deadline - Date.now();
      try {
        // Each look within what is left of the wait, and at most 30 s.
        const stream = await this.get(streamId, { signal, maxRetries: 0, timeout: Math.max(1, Math.min(left, 30_000)) });
        if (stream.live) return stream;
      } catch (error) {
        if (signal?.aborted) throw signal.reason;
        if (!(error instanceof ConnectionError || error instanceof ServerError || error instanceof RateLimitError)) throw error;
      }
      const now = deadline - Date.now();
      if (now <= 0) throw new WaitTimeoutError(`The stream didn't go live within ${timeout} ms`);
      await sleep(Math.min(interval, now), signal);
    }
  }
}
