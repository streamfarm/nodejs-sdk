/**
 * The API's objects and request bodies, named for programs. They come from
 * the API's OpenAPI document (src/generated/openapi.ts, made from
 * spec/openapi.json), so they are exactly what the API sends and takes; the
 * field descriptions are the documentation's. Times are ISO 8601 strings in
 * UTC, ids are UUIDs.
 */
import type { components, operations } from './generated/openapi.js';

type Schemas = components['schemas'];
type Body<Op extends keyof operations> = NonNullable<operations[Op]['requestBody']>['content']['application/json'];

/** The key the client works with: its name, scopes, streams and expiry. */
export type ApiKeyInfo = Schemas['KeyInfo']['key'];
export type Region = Schemas['Region'];
/** A social network connection of the account (no tokens). */
export type Connection = Schemas['Connection'];
export type Stream = Schemas['Stream'];
export type StreamSession = Stream['session'];
export type StreamStats = Stream['stats'];
/** What the encoder publishes while live: codecs, frame size and rate, bitrates, the keyframe interval. */
export type StreamInput = NonNullable<Stream['input']>;
export type StreamInputVideo = NonNullable<StreamInput['video']>;
export type StreamInputAudio = NonNullable<StreamInput['audio']>;
/** What an encoder publishes with: RTMP, and WHIP where the region takes it. */
export type Credentials = Schemas['Credentials'];
/** A tier of the stream's ready-made OBS profile: what it sends and the upload speed it needs. */
export type ObsProfile = Schemas['ObsProfile'];
/** A tier's ready-made OBS profile with its files: put them in a folder named `folder` and import it in OBS. */
export type ObsProfileFiles = Schemas['ObsProfileFiles'];
export type ObsProfileFile = ObsProfileFiles['files'][number];
/** `slow`, `medium` or `fast`, by the streamer's upload speed. */
export type ObsProfileTier = ObsProfile['tier'];
/** `horizontal`, or `vertical` for TikTok and Likee (canvas 1080×1920). */
export type ObsProfileOrientation = ObsProfile['orientation'];
/** The video encoder: `x264` (the CPU, works everywhere), `nvidia`, `amd`, `intel` (a GPU) or `apple` (a Mac). */
export type ObsProfileEncoder = ObsProfileFiles['encoder'];
export type Platform = Schemas['Platform'];
export type Ad = Schemas['Ad'];
/** The ad overlay of a live, transcoded stream. */
export type Overlay = Schemas['Overlay'];
export type Comment = Schemas['Comment'];
export type CommentFragment = NonNullable<Comment['fragments']>[number];
export type DeletedComment = Schemas['DeletedComment'];
export type CommentCounts = Schemas['CommentCounts'];
/** The studio's room: whether it can have guests, who is in it, the invitations. */
export type Studio = Schemas['Studio'];
export type StudioParticipant = Schemas['StudioParticipant'];
export type StudioInvite = Schemas['StudioInvite'];
/** The host's token for the studio's room (LiveKit). */
export type RoomToken = Schemas['RoomToken'];
export type Stats = Schemas['Stats'];
export type Broadcast = Schemas['Broadcast'];
export type Plan = Schemas['Plan'];
export type Payment = Schemas['Payment'];
export type Pagination = Schemas['Pagination'];

export type PlatformType = NonNullable<Platform['type']>;
export type StreamCategory = NonNullable<Stream['category']>;
export type Scope = ApiKeyInfo['scopes'][number];
/** How an encoder publishes: `rtmp` (or SRT) or `webrtc` (WHIP). */
export type PublishSource = NonNullable<Stream['source']>;

export type StreamCreateParams = Body<'postStreams'>;
/** Only the fields to change. */
export type StreamUpdateParams = Body<'patchStreamsByStreamId'>;
export type PlatformCreateParams = Body<'postStreamsByStreamIdPlatforms'>;
export type PlatformDestinationParams = Body<'putStreamsByStreamIdPlatformsByPlatformIdDestination'>;
export type AdCreateParams = Body<'postStreamsByStreamIdAds'>;
/** Only the fields to change; `null` clears the advertiser or the ERID. */
export type AdUpdateParams = Body<'patchStreamsByStreamIdAdsByAdId'>;
export type OverlayShowParams = Body<'postStreamsByStreamIdOverlayShow'>;
export type CommentBanParams = Body<'postStreamsByStreamIdCommentsByCommentIdBan'>;
export type StudioInviteCreateParams = Body<'postStreamsByStreamIdStudioInvites'>;

/** A page of a list: its items and where it is among the pages. */
export interface Page<T> {
  items: T[];
  pagination: Pagination;
}

export interface PageParams {
  /** From 1. */
  page?: number;
  /** Up to 100; 20 by default. */
  size?: number;
}

export interface StreamListParams extends PageParams {
  /** By name. */
  search?: string;
}

export interface ObsProfileListParams {
  /** `horizontal` by default. */
  orientation?: ObsProfileOrientation;
}

export interface ObsProfileParams {
  /** `horizontal` by default. */
  orientation?: ObsProfileOrientation;
  /** `x264` by default. OBS without that encoder shows «Missing Encoders»: x264 is there everywhere. */
  encoder?: ObsProfileEncoder;
  /** Put the stream's key into service.json; wants `streams:credentials` too. Off by default. */
  withKey?: boolean;
  /** The folder name's language; `ru` by default. */
  lang?: 'ru' | 'en';
}

export interface CommentListParams {
  /**
   * The last comment's `uuid` of the previous answer: the answer is then in
   * the order StreamFarm got the comments (`receivedAt`) — up to 50 stored
   * 5 seconds before it, itself, and up to `limit` after it. Drop the ones
   * you have; the answer's last comment is the next `after`. The cursor for
   * following the chat; `comments.watch` does it for you.
   */
  after?: string;
  /** Only those published after it (by `publishedAt`, the platform's time). Not with `after`. */
  since?: string | Date;
  /** Up to 500; 100 by default. */
  limit?: number;
  /** Only from these kinds of platform. */
  platformTypes?: readonly PlatformType[];
}

export interface CommentCountParams {
  /** Count those published from then on, e.g. the broadcast's `session.startedAt`. */
  since?: string | Date;
  platformTypes?: readonly PlatformType[];
}

export interface DeletedCommentListParams {
  /** Only those deleted after it: pass the last `deletedAt` you got. */
  since?: string | Date;
  /** Up to 500; 100 by default. */
  limit?: number;
}

export interface StatsParams {
  /** The first day, `YYYY-MM-DD`; by default 30 days (12 months by month) before `to`. */
  from?: string;
  /** The last day, included; today by default. */
  to?: string;
  /** By `day` (up to 400) or `month` (up to 60); `day` by default. */
  interval?: 'day' | 'month';
  /** An IANA time zone for the days, e.g. `Europe/Moscow`; UTC by default. */
  timeZone?: string;
  /** Only this stream. */
  streamUuid?: string;
}

export interface BroadcastListParams extends PageParams {
  /** Only this stream's. */
  streamUuid?: string;
  /** Only those started from then on. */
  from?: string | Date;
  /** Only those started before then. */
  to?: string | Date;
}

/** An invitation just made: the invitation and the guest's link. */
export interface StudioInviteCreated {
  invite: StudioInvite;
  /** `https://studio.streamfarm.ru/join/<token>`: give it to the guest. */
  url: string;
}
