import { segment, type RequestOptions } from '../http.js';
import type { RoomToken, Studio as StudioRoom, StudioInvite, StudioInviteCreateParams, StudioInviteCreated, StudioParticipant } from '../types.js';
import { Resource } from './base.js';

const studioPath = (streamId: string) => `/streams/${segment(streamId, 'streamId')}/studio`;

/** A stream's studio room: guests and their invitations. */
export class Studio extends Resource {
  /** Whether the room can have guests, who is in it and the invitations (`studio:read`). */
  async get(streamId: string, options?: RequestOptions): Promise<StudioRoom> {
    return this.transport.request({ method: 'GET', path: studioPath(streamId) }, options);
  }

  /** Who is in the room, on stage and backstage (`studio:read`). */
  async participants(streamId: string, options?: RequestOptions): Promise<StudioParticipant[]> {
    return this.items({ method: 'GET', path: `${studioPath(streamId)}/participants` }, options);
  }

  /** Removes a guest from the room; a personal link is revoked with them (`studio:write`). */
  async removeParticipant(streamId: string, identity: string, options?: RequestOptions): Promise<void> {
    return this.none({ method: 'DELETE', path: `${studioPath(streamId)}/participants/${segment(identity, 'identity')}` }, options);
  }

  /** The invitations; their links only for a key with `studio:write` (`studio:read`). */
  async invites(streamId: string, options?: RequestOptions): Promise<StudioInvite[]> {
    return this.items({ method: 'GET', path: `${studioPath(streamId)}/invites` }, options);
  }

  /** Makes an invitation and returns it with the guest's link (`studio:write`). */
  async createInvite(streamId: string, params: StudioInviteCreateParams = {}, options?: RequestOptions): Promise<StudioInviteCreated> {
    const { item, url } = await this.transport.request<{ item: StudioInvite; url: string }>(
      { method: 'POST', path: `${studioPath(streamId)}/invites`, body: params },
      options,
    );
    return { invite: item, url };
  }

  /** Revokes an invitation: its link lets nobody in any more (`studio:write`). */
  async revokeInvite(streamId: string, inviteId: string, options?: RequestOptions): Promise<void> {
    return this.none({ method: 'DELETE', path: `${studioPath(streamId)}/invites/${segment(inviteId, 'inviteId')}` }, options);
  }

  /** The host's token for the room, for a program that makes the frame itself (`studio:write`). */
  async hostToken(streamId: string, options?: RequestOptions): Promise<RoomToken> {
    return this.item({ method: 'POST', path: `${studioPath(streamId)}/token` }, options);
  }
}
