/** Owner: platform builder. Profile, devices, agent tokens, OAuth grants, audit, push subscriptions. ARCHITECTURE.md §8 */
import type { Ctx } from './db.ts';
import { maybeOne, one } from './db.ts';
import type {
  AgentTokenView,
  AuditEntryView,
  CreatedSecret,
  DeviceView,
  OAuthGrantView,
  ProfileView,
} from './contracts.ts';
import type { TokenScope } from '@nett/core/types.ts';
import { dateInZone } from '@nett/core/ledger/dates.ts';
import type { AiSettingsPatch } from './contracts-ai.ts';
import { AI_POLICY } from './ai/config.ts';
import { aiProfileFields, aiSettingsPatch } from './ai/consent.ts';
import type { AiProfileRow } from './ai/consent.ts';
import { NettError } from './errors.ts';
import { displayPrefix, generateToken, sha256Hex } from './platform/tokens.ts';
import {
  iso,
  isoRequired,
  requireId,
  requireInt,
  requireLabel,
  requireTimeZone,
  requireTrackFrom,
} from './platform/validate.ts';

/** Active (unrevoked) devices / agent tokens a user may hold at once. */
export const MAX_ACTIVE_DEVICES = 20;
export const MAX_ACTIVE_AGENT_TOKENS = 20;
const MAX_TOKEN_DAYS = 365;
const DAY_MS = 86_400_000;

// ------------------------------------------------------------------------------------------
// Profile
// ------------------------------------------------------------------------------------------

interface ProfileRow extends AiProfileRow {
  owner_id: string;
  email: string | null;
  display_name: string | null;
  base_currency: string;
  timezone: string;
  push_threshold_major: number;
  digest_hour: number;
  cash_check_weekday: number;
  onboarding: Record<string, unknown>;
  is_demo: boolean;
  track_from: string | null;
}

/** The flags the owner sets; `continued` is derived from them, never written. */
type OnboardingFlags = Omit<ProfileView['onboarding'], 'continued'>;

const ONBOARDING_KEYS = {
  accountsDone: 'accounts_done',
  shortcutDone: 'shortcut_done',
  firstImportDone: 'first_import_done',
  agentDone: 'agent_done',
  dismissed: 'dismissed',
} as const satisfies Record<keyof OnboardingFlags, string>;

/** What exists for each setup step, whichever screen it was made on. */
interface SetupFacts {
  has_accounts: boolean;
  has_device: boolean;
  has_import: boolean;
  has_agent: boolean;
}

function toProfile(row: ProfileRow & SetupFacts): ProfileView {
  const flag = (key: keyof typeof ONBOARDING_KEYS): boolean => row.onboarding[ONBOARDING_KEYS[key]] === true;
  return {
    userId: row.owner_id,
    email: row.email,
    displayName: row.display_name,
    baseCurrency: row.base_currency,
    timeZone: row.timezone,
    pushThresholdMajor: row.push_threshold_major,
    digestHour: row.digest_hour,
    cashCheckWeekday: row.cash_check_weekday,
    // A step is done when the owner tapped through it or when the thing it sets up exists.
    onboarding: {
      accountsDone: flag('accountsDone') || row.has_accounts,
      shortcutDone: flag('shortcutDone') || row.has_device,
      firstImportDone: flag('firstImportDone') || row.has_import,
      agentDone: flag('agentDone') || row.has_agent,
      dismissed: flag('dismissed'),
      continued: {
        accountsDone: flag('accountsDone'),
        shortcutDone: flag('shortcutDone'),
        firstImportDone: flag('firstImportDone'),
        agentDone: flag('agentDone'),
      },
    },
    isDemo: row.is_demo,
    trackFrom: row.track_from,
    ...aiProfileFields(row, AI_POLICY),
  };
}

/**
 * The profile, with setup steps derived from what exists (D-034): a live bank or card account, a
 * live device token, a statement that was read (reconciled or held), a live agent token or OAuth
 * connection. RLS limits every subquery to the owner.
 */
export async function getProfile(ctx: Ctx): Promise<ProfileView> {
  const rows = await ctx.tx<(ProfileRow & SetupFacts)[]>`
    select owner_id, nett.my_email() as email, display_name, base_currency::text, timezone,
           push_threshold_major, digest_hour, cash_check_weekday, onboarding, is_demo,
           track_from::text as track_from, ai_enabled, ai_consent_version, ai_consent_at,
           exists (select 1 from nett.accounts
                   where kind in ('bank', 'credit_card') and archived_at is null) as has_accounts,
           exists (select 1 from nett.devices where revoked_at is null) as has_device,
           exists (select 1 from nett.statement_imports
                   where status in ('reconciled', 'held')) as has_import,
           (exists (select 1 from nett.agent_tokens
                    where revoked_at is null and (expires_at is null or expires_at > ${ctx.now}))
            or exists (select 1 from nett.oauth_grants where revoked_at is null)) as has_agent
    from nett.profiles where owner_id = ${ctx.userId}`;
  return toProfile(one(rows, 'profile'));
}

export type ProfilePatch = Partial<
  Pick<ProfileView, 'displayName' | 'timeZone' | 'pushThresholdMajor' | 'digestHour' | 'cashCheckWeekday'>
> & {
  onboarding?: Partial<OnboardingFlags>;
  /**
   * The first day Nett counts (YYYY-MM-DD, today or earlier). A change applies to statements and
   * SMS that arrive afterwards; nothing already in the ledger moves (docs/DECISIONS.md).
   */
  trackFrom?: string;
} & AiSettingsPatch;

function onboardingPatch(patch: ProfilePatch['onboarding']): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (patch === undefined) return out;
  for (const [key, column] of Object.entries(ONBOARDING_KEYS)) {
    const value: unknown = Reflect.get(patch, key);
    if (value === undefined) continue;
    if (typeof value !== 'boolean') {
      throw new NettError('invalid_input', `onboarding.${key} must be true or false`);
    }
    out[column] = value;
  }
  return out;
}

/** undefined = leave as is; null or blank = clear; otherwise a trimmed label. */
function displayNamePatch(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value.trim() === '') return null;
  return requireLabel(value, 'displayName', 80);
}

export async function updateProfile(ctx: Ctx, patch: ProfilePatch): Promise<ProfileView> {
  const displayName = displayNamePatch(patch.displayName);
  const timeZone = patch.timeZone === undefined ? undefined : requireTimeZone(patch.timeZone);
  const threshold =
    patch.pushThresholdMajor === undefined
      ? undefined
      : requireInt(patch.pushThresholdMajor, 'pushThresholdMajor', 0, 1_000_000_000);
  const digestHour =
    patch.digestHour === undefined ? undefined : requireInt(patch.digestHour, 'digestHour', 0, 23);
  const weekday =
    patch.cashCheckWeekday === undefined
      ? undefined
      : requireInt(patch.cashCheckWeekday, 'cashCheckWeekday', 0, 6);
  const onboarding = onboardingPatch(patch.onboarding);
  const trackFrom =
    patch.trackFrom === undefined ? undefined : await trackFromPatch(ctx, patch.trackFrom, timeZone);
  // The switch, and consent to the current disclosure only, stamped with the request's time.
  const ai = aiSettingsPatch(patch, AI_POLICY.disclosureVersion);
  const consenting = ai.consentVersion !== undefined;
  if (consenting && !AI_POLICY.disclosureApproved) {
    throw new NettError('invalid_input', 'This explanation of how Nett uses AI is still in draft.');
  }
  // The demo is one workspace shared by every visitor, and AI is off there (D-117): an AI change
  // never lands on it. The update's own `where` holds that; refused, nothing in the patch is written.
  const changesAi = ai.aiEnabled !== undefined || consenting;

  const updated = await ctx.tx`
    update nett.profiles set
      display_name = case when ${displayName !== undefined} then ${displayName ?? null} else display_name end,
      timezone = coalesce(${timeZone ?? null}, timezone),
      push_threshold_major = coalesce(${threshold ?? null}::integer, push_threshold_major),
      digest_hour = coalesce(${digestHour ?? null}::smallint, digest_hour),
      cash_check_weekday = coalesce(${weekday ?? null}::smallint, cash_check_weekday),
      onboarding = onboarding || ${ctx.tx.json(onboarding)}::jsonb,
      track_from = coalesce(${trackFrom ?? null}::date, track_from),
      ai_enabled = coalesce(${ai.aiEnabled ?? null}::boolean, ai_enabled),
      ai_consent_version = case when ${consenting} then ${ai.consentVersion ?? null} else ai_consent_version end,
      ai_consent_at = case when ${consenting} then ${ctx.now}::timestamptz else ai_consent_at end
    where owner_id = ${ctx.userId}
      and (not ${changesAi} or not is_demo)
    returning owner_id`;
  if (updated.length === 0 && changesAi) await assertNotDemo(ctx, 'AI settings');
  one(updated, 'profile');
  return getProfile(ctx);
}

/** A new first day Nett counts: a real date, today or earlier in the owner's (new) time zone. */
async function trackFromPatch(ctx: Ctx, value: string, newTimeZone: string | undefined): Promise<string> {
  const [row] = await ctx.tx<
    { timezone: string }[]
  >`select timezone from nett.profiles where owner_id = ${ctx.userId}`;
  return requireTrackFrom(value, dateInZone(ctx.now, newTimeZone ?? row?.timezone ?? 'UTC'));
}

/** Refuses what the shared demo workspace must not change (devices, AI settings, bank SMS senders). */
export async function assertNotDemo(ctx: Ctx, what: string): Promise<void> {
  const rows = await ctx.tx<
    { is_demo: boolean }[]
  >`select is_demo from nett.profiles where owner_id = ${ctx.userId}`;
  if (maybeOne(rows)?.is_demo === true) {
    throw new NettError('permission_denied', `${what} are not available in the demo workspace`);
  }
}

// ------------------------------------------------------------------------------------------
// Devices (write-only SMS ingest tokens)
// ------------------------------------------------------------------------------------------

interface DeviceRow {
  id: string;
  name: string;
  token_prefix: string;
  created_at: Date;
  last_used_at: Date | null;
  revoked_at: Date | null;
  sms_count: number;
}

function toDevice(row: DeviceRow): DeviceView {
  return {
    id: row.id,
    name: row.name,
    tokenPrefix: row.token_prefix,
    createdAt: isoRequired(row.created_at),
    lastUsedAt: iso(row.last_used_at),
    revokedAt: iso(row.revoked_at),
    smsCount: row.sms_count,
  };
}

export async function listDevices(ctx: Ctx): Promise<DeviceView[]> {
  const rows = await ctx.tx<DeviceRow[]>`
    select d.id, d.name, d.token_prefix, d.created_at, d.last_used_at, d.revoked_at,
           (select count(*)::integer from nett.originals o where o.device_id = d.id) as sms_count
    from nett.devices d
    order by d.revoked_at is not null, d.created_at desc, d.id`;
  return rows.map((row) => toDevice(row));
}

/** Token format 'nett_dev_' + 32 base62 chars. Only the sha256 is stored. */
export async function createDevice(ctx: Ctx, name: string): Promise<CreatedSecret<DeviceView>> {
  const label = requireLabel(name, 'Device name', 60);
  await assertNotDemo(ctx, 'Devices');
  const active = await ctx.tx<{ n: number }[]>`
    select count(*)::integer as n from nett.devices where revoked_at is null`;
  if (one(active).n >= MAX_ACTIVE_DEVICES) {
    throw new NettError('invalid_input', `At most ${MAX_ACTIVE_DEVICES} active devices. Revoke one first.`);
  }
  const token = generateToken('device');
  const rows = await ctx.tx<DeviceRow[]>`
    insert into nett.devices (owner_id, name, token_hash, token_prefix, created_at)
    values (${ctx.userId}, ${label}, ${await sha256Hex(token)}, ${displayPrefix(token)}, ${ctx.now})
    returning id, name, token_prefix, created_at, last_used_at, revoked_at, 0 as sms_count`;
  return { item: toDevice(one(rows)), token };
}

/**
 * A new token for a device that has never sent anything (D-056): "Add the Nett Shortcut" sets up
 * the device the guide's link names (Settings → Set up the Shortcut), instead of making a second
 * one. The old token stops working.
 * Once a device has been heard from its token stays (`conflict`): a phone may be using it. Revoked,
 * unknown and other people's devices are not_found.
 */
export async function reissueDeviceToken(ctx: Ctx, id: string): Promise<CreatedSecret<DeviceView>> {
  const deviceId = requireId(id, 'device');
  await assertNotDemo(ctx, 'Devices');
  const token = generateToken('device');
  // One statement, so a device heard from in between keeps its token.
  const rows = await ctx.tx<DeviceRow[]>`
    update nett.devices d
    set token_hash = ${await sha256Hex(token)}, token_prefix = ${displayPrefix(token)}
    where d.id = ${deviceId} and d.revoked_at is null and d.last_used_at is null
    returning d.id, d.name, d.token_prefix, d.created_at, d.last_used_at, d.revoked_at,
      (select count(*)::integer from nett.originals o where o.device_id = d.id) as sms_count`;
  const updated = maybeOne(rows);
  if (updated !== null) return { item: toDevice(updated), token };
  const active = await ctx.tx<{ name: string }[]>`
    select name from nett.devices where id = ${deviceId} and revoked_at is null`;
  const device = one(active, 'device');
  throw new NettError(
    'conflict',
    `${device.name} has already sent messages, so its token stays. Add a new device instead.`,
  );
}

/**
 * Renames an active device; its token is unchanged. Revoked, unknown and others' are not_found; the
 * demo refuses it, as it refuses adding a device.
 */
export async function renameDevice(ctx: Ctx, id: string, name: string): Promise<DeviceView> {
  const deviceId = requireId(id, 'device');
  const label = requireLabel(name, 'Device name', 60);
  await assertNotDemo(ctx, 'Devices');
  const rows = await ctx.tx<DeviceRow[]>`
    update nett.devices d set name = ${label}
    where d.id = ${deviceId} and d.revoked_at is null
    returning d.id, d.name, d.token_prefix, d.created_at, d.last_used_at, d.revoked_at,
      (select count(*)::integer from nett.originals o where o.device_id = d.id) as sms_count`;
  return toDevice(one(rows, 'device'));
}

/** Idempotent: revoking a revoked device is fine; an unknown id is not_found. */
export async function revokeDevice(ctx: Ctx, id: string): Promise<void> {
  const deviceId = requireId(id, 'device');
  const rows = await ctx.tx<{ id: string }[]>`
    update nett.devices set revoked_at = coalesce(revoked_at, ${ctx.now})
    where id = ${deviceId} returning id`;
  one(rows, 'device');
}

// ------------------------------------------------------------------------------------------
// Agent tokens (personal access tokens for MCP)
// ------------------------------------------------------------------------------------------

interface AgentTokenRow {
  id: string;
  name: string;
  scope: TokenScope;
  token_prefix: string;
  created_at: Date;
  last_used_at: Date | null;
  expires_at: Date | null;
  revoked_at: Date | null;
}

function toAgentToken(row: AgentTokenRow): AgentTokenView {
  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    tokenPrefix: row.token_prefix,
    createdAt: isoRequired(row.created_at),
    lastUsedAt: iso(row.last_used_at),
    expiresAt: iso(row.expires_at),
    revokedAt: iso(row.revoked_at),
  };
}

function requireScope(value: unknown): TokenScope {
  if (value !== 'read' && value !== 'read_write') {
    throw new NettError('invalid_input', "scope must be 'read' or 'read_write'");
  }
  return value;
}

export async function listAgentTokens(ctx: Ctx): Promise<AgentTokenView[]> {
  const rows = await ctx.tx<AgentTokenRow[]>`
    select id, name, scope::text, token_prefix, created_at, last_used_at, expires_at, revoked_at
    from nett.agent_tokens
    order by revoked_at is not null, created_at desc, id`;
  return rows.map((row) => toAgentToken(row));
}

/** Token format 'nett_pat_' + 40 base62 chars. Only the sha256 is stored. */
export async function createAgentToken(
  ctx: Ctx,
  input: { name: string; scope: TokenScope; expiresInDays?: number | null },
): Promise<CreatedSecret<AgentTokenView>> {
  const label = requireLabel(input.name, 'Token name', 60);
  const scope = requireScope(input.scope);
  const days =
    input.expiresInDays === undefined || input.expiresInDays === null
      ? null
      : requireInt(input.expiresInDays, 'expiresInDays', 1, MAX_TOKEN_DAYS);
  await assertNotDemo(ctx, 'Agent tokens');
  const active = await ctx.tx<{ n: number }[]>`
    select count(*)::integer as n from nett.agent_tokens
    where revoked_at is null and (expires_at is null or expires_at > ${ctx.now})`;
  if (one(active).n >= MAX_ACTIVE_AGENT_TOKENS) {
    throw new NettError(
      'invalid_input',
      `At most ${MAX_ACTIVE_AGENT_TOKENS} active agent tokens. Revoke one first.`,
    );
  }
  const token = generateToken('agent');
  const expiresAt = days === null ? null : new Date(ctx.now.getTime() + days * DAY_MS);
  const rows = await ctx.tx<AgentTokenRow[]>`
    insert into nett.agent_tokens (owner_id, name, scope, token_hash, token_prefix, created_at, expires_at)
    values (${ctx.userId}, ${label}, ${scope}, ${await sha256Hex(token)}, ${displayPrefix(token)}, ${ctx.now}, ${expiresAt})
    returning id, name, scope::text, token_prefix, created_at, last_used_at, expires_at, revoked_at`;
  return { item: toAgentToken(one(rows)), token };
}

export async function revokeAgentToken(ctx: Ctx, id: string): Promise<void> {
  const tokenId = requireId(id, 'agent token');
  const rows = await ctx.tx<{ id: string }[]>`
    update nett.agent_tokens set revoked_at = coalesce(revoked_at, ${ctx.now})
    where id = ${tokenId} returning id`;
  one(rows, 'agent token');
}

// ------------------------------------------------------------------------------------------
// OAuth grants (third-party MCP clients, recorded by the consent page)
// ------------------------------------------------------------------------------------------

interface OAuthGrantRow {
  id: string;
  client_id: string;
  client_name: string | null;
  scope: TokenScope;
  created_at: Date;
  last_used_at: Date | null;
  revoked_at: Date | null;
}

function toGrant(row: OAuthGrantRow): OAuthGrantView {
  return {
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name,
    scope: row.scope,
    createdAt: isoRequired(row.created_at),
    lastUsedAt: iso(row.last_used_at),
    revokedAt: iso(row.revoked_at),
  };
}

export async function listOAuthGrants(ctx: Ctx): Promise<OAuthGrantView[]> {
  const rows = await ctx.tx<OAuthGrantRow[]>`
    select id, client_id, client_name, scope::text, created_at, last_used_at, revoked_at
    from nett.oauth_grants
    order by revoked_at is not null, created_at desc, id`;
  return rows.map((row) => toGrant(row));
}

/** Consent: grant (or re-grant after a revoke, or change the scope of) one OAuth client. */
export async function upsertOAuthGrant(
  ctx: Ctx,
  input: { clientId: string; clientName: string | null; scope: TokenScope },
): Promise<OAuthGrantView> {
  const clientId = requireLabel(input.clientId, 'clientId', 200);
  const clientName =
    input.clientName === null || input.clientName.trim() === ''
      ? null
      : requireLabel(input.clientName, 'clientName', 120);
  const scope = requireScope(input.scope);
  await assertNotDemo(ctx, 'Agent connections');
  const rows = await ctx.tx<OAuthGrantRow[]>`
    insert into nett.oauth_grants (owner_id, client_id, client_name, scope, created_at)
    values (${ctx.userId}, ${clientId}, ${clientName}, ${scope}, ${ctx.now})
    on conflict (owner_id, client_id) do update
      set client_name = excluded.client_name, scope = excluded.scope, revoked_at = null
    returning id, client_id, client_name, scope::text, created_at, last_used_at, revoked_at`;
  return toGrant(one(rows));
}

export async function revokeOAuthGrant(ctx: Ctx, id: string): Promise<void> {
  const grantId = requireId(id, 'grant');
  const rows = await ctx.tx<{ id: string }[]>`
    update nett.oauth_grants set revoked_at = coalesce(revoked_at, ${ctx.now})
    where id = ${grantId} returning id`;
  one(rows, 'grant');
}

// ------------------------------------------------------------------------------------------
// Audit log
// ------------------------------------------------------------------------------------------

interface AuditRow {
  id: number;
  at: Date;
  actor_type: AuditEntryView['actorType'];
  actor_label: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  outcome: AuditEntryView['outcome'];
}

/** Newest first. `before` is the id of the last entry of the previous page. */
export async function listAudit(
  ctx: Ctx,
  opts: { limit?: number; before?: number } = {},
): Promise<AuditEntryView[]> {
  const limit = opts.limit === undefined ? 50 : requireInt(opts.limit, 'limit', 1, 200);
  const before =
    opts.before === undefined ? null : requireInt(opts.before, 'before', 1, Number.MAX_SAFE_INTEGER);
  const rows = await ctx.tx<AuditRow[]>`
    select id, at, actor_type::text, actor_label, action, target_type, target_id, outcome
    from nett.audit_log
    where (${before}::bigint is null or id < ${before}::bigint)
    order by id desc
    limit ${limit}`;
  return rows.map((row) => ({
    id: row.id,
    at: isoRequired(row.at),
    actorType: row.actor_type,
    actorLabel: row.actor_label,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    outcome: row.outcome,
  }));
}

// ------------------------------------------------------------------------------------------
// Web push subscriptions
// ------------------------------------------------------------------------------------------

const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/u;

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** Subscriptions one user may hold (enforced atomically by nett.claim_push_subscription). */
export const MAX_PUSH_SUBSCRIPTIONS = 10;

/**
 * The push services browsers subscribe with. The dispatcher POSTs to the endpoint from the server,
 * so anything else (internal hosts, arbitrary sites) is refused. `exact` hosts match as written;
 * `suffix` hosts match any subdomain on a label boundary.
 */
export const PUSH_SERVICE_HOSTS = {
  exact: ['fcm.googleapis.com'], // Chrome, Edge (Chromium), Android
  suffix: [
    'push.services.mozilla.com', // Firefox (autopush)
    'push.apple.com', // Safari, iOS home screen apps
    'notify.windows.com', // Windows WNS
  ],
} as const;

/** True for an https URL on a known push service host, default port, no credentials. */
export function isPushServiceEndpoint(url: URL): boolean {
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') {
    return false;
  }
  const host = url.hostname;
  return (
    PUSH_SERVICE_HOSTS.exact.some((h) => host === h) ||
    PUSH_SERVICE_HOSTS.suffix.some((h) => host.endsWith(`.${h}`))
  );
}

function requirePushEndpoint(value: unknown): string {
  if (typeof value !== 'string' || value.length > 1000) {
    throw new NettError('invalid_input', 'invalid push endpoint');
  }
  const url = parseUrl(value);
  if (url === null) throw new NettError('invalid_input', 'invalid push endpoint');
  if (!isPushServiceEndpoint(url)) {
    throw new NettError('invalid_input', 'push endpoint must be a browser push service');
  }
  return value;
}

/** Postgres SQLSTATE of a failed statement, if any. */
export function sqlState(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const code: unknown = Reflect.get(error, 'code');
  return typeof code === 'string' ? code : null;
}

/** The claim function's refusals as NettErrors; anything else unchanged. */
function pushClaimError(error: unknown): unknown {
  if (error instanceof NettError) return error;
  const state = sqlState(error);
  if (state === '42501') {
    return new NettError('permission_denied', 'Notifications are not available in this workspace.');
  }
  if (state === '54000') {
    return new NettError(
      'conflict',
      `Notifications are on for ${MAX_PUSH_SUBSCRIPTIONS} devices already. Turn them off on one you no longer use.`,
    );
  }
  return error;
}

function requireKey(value: unknown, what: string, min: number, max: number): string {
  if (typeof value !== 'string' || value.length < min || value.length > max || !BASE64URL.test(value)) {
    throw new NettError('invalid_input', `invalid push ${what}`);
  }
  return value;
}

/**
 * Saves (or takes over, when another user of this browser had it) a push subscription. Only known
 * push services, at most MAX_PUSH_SUBSCRIPTIONS per user, never for the shared demo workspace.
 */
export async function savePushSubscription(
  ctx: Ctx,
  sub: { endpoint: string; p256dh: string; auth: string; userAgent?: string },
): Promise<void> {
  const endpoint = requirePushEndpoint(sub.endpoint);
  const p256dh = requireKey(sub.p256dh, 'key', 16, 200);
  const auth = requireKey(sub.auth, 'auth secret', 8, 100);
  const userAgent = sub.userAgent === undefined ? null : sub.userAgent.slice(0, 300);
  try {
    await ctx.tx`select nett.claim_push_subscription(${endpoint}, ${p256dh}, ${auth}, ${userAgent})`;
  } catch (error) {
    throw pushClaimError(error);
  }
}

/** Idempotent; only ever touches the caller's own subscription (RLS). */
export async function deletePushSubscription(ctx: Ctx, endpoint: string): Promise<void> {
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return;
  await ctx.tx`delete from nett.push_subscriptions where endpoint = ${endpoint}`;
}
