import { segment, type RequestOptions } from '../http.js';
import type { Ad, AdCreateParams, AdUpdateParams, Overlay, OverlayShowParams } from '../types.js';
import { Resource } from './base.js';

const adsPath = (streamId: string, adId?: string) => `/streams/${segment(streamId, 'streamId')}/ads`
  + (adId === undefined ? '' : `/${segment(adId, 'adId')}`);

/** A stream's ads (with the advertiser and ERID the law asks for). */
export class Ads extends Resource {
  async list(streamId: string, options?: RequestOptions): Promise<Ad[]> {
    return this.items({ method: 'GET', path: adsPath(streamId) }, options);
  }

  /** Adds an ad, off air (`ads:write`). To show it, it needs `advertiser` and `erid`. */
  async create(streamId: string, params: AdCreateParams, options?: RequestOptions): Promise<Ad> {
    return this.item({ method: 'POST', path: adsPath(streamId), body: params }, options);
  }

  /** Changes the given fields; `null` clears the advertiser or the ERID (`ads:write`). */
  async update(streamId: string, adId: string, params: AdUpdateParams, options?: RequestOptions): Promise<Ad> {
    return this.item({ method: 'PATCH', path: adsPath(streamId, adId), body: params }, options);
  }

  /** Deletes an ad that isn't on air: hide it first, or ConflictError `ad_on_air` (`ads:write`). */
  async delete(streamId: string, adId: string, options?: RequestOptions): Promise<void> {
    return this.none({ method: 'DELETE', path: adsPath(streamId, adId) }, options);
  }
}

const overlayPath = (streamId: string) => `/streams/${segment(streamId, 'streamId')}/overlay`;

/** The ad overlay of a live, transcoded stream. */
export class AdOverlay extends Resource {
  /** The ad on air and how long it has left (`ads:read`). */
  async get(streamId: string, options?: RequestOptions): Promise<Overlay> {
    return this.item({ method: 'GET', path: overlayPath(streamId) }, options);
  }

  /**
   * Puts an ad on air for `durationSec` (by default the ad's own) (`overlay:write`).
   * The stream must be live and transcoded, with paid promotion on.
   */
  async show(streamId: string, params: OverlayShowParams, options?: RequestOptions): Promise<Overlay> {
    return this.item({ method: 'POST', path: `${overlayPath(streamId)}/show`, body: params }, options);
  }

  /** Takes the ad off air; nothing on air is fine too (`overlay:write`). */
  async hide(streamId: string, options?: RequestOptions): Promise<Overlay> {
    return this.item({ method: 'POST', path: `${overlayPath(streamId)}/hide` }, options);
  }
}
