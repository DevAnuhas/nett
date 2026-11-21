/** Owner: platform builder. Profile, devices, agent tokens, OAuth grants, audit, push subscriptions. ARCHITECTURE.md §8 */
import type { Ctx } from './db.ts';
import type {
  AgentTokenView,
  AuditEntryView,
  CreatedSecret,
  DeviceView,
  OAuthGrantView,
  ProfileView,
} from './contracts.ts';
import type { TokenScope } from '@nett/core/types.ts';
import { notImplementedAsync } from './errors.ts';

export async function getProfile(_ctx: Ctx): Promise<ProfileView> {
  return notImplementedAsync('getProfile');
}
export async function updateProfile(
  _ctx: Ctx,
  _patch: Partial<
    Pick<ProfileView, 'displayName' | 'timeZone' | 'pushThresholdMajor' | 'digestHour' | 'cashCheckWeekday'>
  > & { onboarding?: Partial<ProfileView['onboarding']> },
): Promise<ProfileView> {
  return notImplementedAsync('updateProfile');
}

export async function listDevices(_ctx: Ctx): Promise<DeviceView[]> {
  return notImplementedAsync('listDevices');
}
/** Token format 'nett_dev_' + 32 base62 chars. Only the sha256 is stored. */
export async function createDevice(_ctx: Ctx, _name: string): Promise<CreatedSecret<DeviceView>> {
  return notImplementedAsync('createDevice');
}
export async function revokeDevice(_ctx: Ctx, _id: string): Promise<void> {
  return notImplementedAsync('revokeDevice');
}

export async function listAgentTokens(_ctx: Ctx): Promise<AgentTokenView[]> {
  return notImplementedAsync('listAgentTokens');
}
/** Token format 'nett_pat_' + 40 base62 chars. Only the sha256 is stored. */
export async function createAgentToken(
  _ctx: Ctx,
  _input: { name: string; scope: TokenScope; expiresInDays?: number | null },
): Promise<CreatedSecret<AgentTokenView>> {
  return notImplementedAsync('createAgentToken');
}
export async function revokeAgentToken(_ctx: Ctx, _id: string): Promise<void> {
  return notImplementedAsync('revokeAgentToken');
}

export async function listOAuthGrants(_ctx: Ctx): Promise<OAuthGrantView[]> {
  return notImplementedAsync('listOAuthGrants');
}
export async function upsertOAuthGrant(
  _ctx: Ctx,
  _input: { clientId: string; clientName: string | null; scope: TokenScope },
): Promise<OAuthGrantView> {
  return notImplementedAsync('upsertOAuthGrant');
}
export async function revokeOAuthGrant(_ctx: Ctx, _id: string): Promise<void> {
  return notImplementedAsync('revokeOAuthGrant');
}

export async function listAudit(
  _ctx: Ctx,
  _opts?: { limit?: number; before?: number },
): Promise<AuditEntryView[]> {
  return notImplementedAsync('listAudit');
}

export async function savePushSubscription(
  _ctx: Ctx,
  _sub: { endpoint: string; p256dh: string; auth: string; userAgent?: string },
): Promise<void> {
  return notImplementedAsync('savePushSubscription');
}
export async function deletePushSubscription(_ctx: Ctx, _endpoint: string): Promise<void> {
  return notImplementedAsync('deletePushSubscription');
}
