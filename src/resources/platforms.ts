import { segment, type RequestOptions } from '../http.js';
import type { Platform, PlatformCreateParams, PlatformDestinationParams } from '../types.js';
import { Resource } from './base.js';

const path = (streamId: string, platformId?: string) => `/streams/${segment(streamId, 'streamId')}/platforms`
  + (platformId === undefined ? '' : `/${segment(platformId, 'platformId')}`);

/** Where a stream is pushed: social platforms and RTMP servers. */
export class Platforms extends Resource {
  /** The stream's platforms and their state, without keys (`platforms:read`). */
  async list(streamId: string, options?: RequestOptions): Promise<Platform[]> {
    return this.items({ method: 'GET', path: path(streamId) }, options);
  }

  /**
   * Adds a platform (`platforms:write`); a live stream starts pushing to it
   * at once. VK, VK Видео Live and YouTube take nothing but `type` (they use
   * the account's connection), Telegram takes `chat`, OK, Twitch and
   * GoodGame may take `key` (else the one saved in the account), the others
   * need `server` and `key`.
   */
  async add(streamId: string, params: PlatformCreateParams, options?: RequestOptions): Promise<Platform> {
    return this.item({ method: 'POST', path: path(streamId), body: params }, options);
  }

  /** A new server and key; a live platform restarts on them (`platforms:write`). */
  async setDestination(streamId: string, platformId: string, params: PlatformDestinationParams, options?: RequestOptions): Promise<Platform> {
    return this.item({ method: 'PUT', path: `${path(streamId, platformId)}/destination`, body: params }, options);
  }

  /** Pushes to the platform whenever the stream is live (`platforms:write`). */
  async enable(streamId: string, platformId: string, options?: RequestOptions): Promise<Platform> {
    return this.item({ method: 'POST', path: `${path(streamId, platformId)}/enable` }, options);
  }

  /** Stops pushing to the platform; it stays in the list (`platforms:write`). */
  async disable(streamId: string, platformId: string, options?: RequestOptions): Promise<Platform> {
    return this.item({ method: 'POST', path: `${path(streamId, platformId)}/disable` }, options);
  }

  /** Removes the platform from the stream (`platforms:write`). */
  async delete(streamId: string, platformId: string, options?: RequestOptions): Promise<void> {
    return this.none({ method: 'DELETE', path: path(streamId, platformId) }, options);
  }
}
