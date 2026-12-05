'use server';
/** Profile, device tokens, agent tokens, OAuth grants. Secrets are returned once and never logged. */
import { refresh } from 'next/cache';
import { z } from 'zod';
import { ISO_DATE_FORMAT } from '@nett/core/ledger/dates.ts';
import { access } from '@nett/server';
import type {
  AgentTokenView,
  CreatedSecret,
  DeviceView,
  OAuthGrantView,
  ProfileView,
} from '@nett/server/contracts.ts';
import { mutate } from '@/lib/data/mutate';
import type { ActionResult } from '@/lib/data/result';
import { profileRefusal } from '@/lib/settings/profile';
import { uiError } from '@/lib/ui-error';

const ID = z.uuid();
const NAME = z.string().trim().min(1).max(60);

const PROFILE = z.object({
  displayName: z.string().trim().max(80).nullable().optional(),
  timeZone: z.string().min(1).max(64).optional(),
  pushThresholdMajor: z.number().int().min(0).max(100_000_000).optional(),
  digestHour: z.number().int().min(0).max(23).optional(),
  cashCheckWeekday: z.number().int().min(0).max(6).optional(),
  trackFrom: z.string().regex(ISO_DATE_FORMAT).optional(),
  onboarding: z
    .object({
      accountsDone: z.boolean().optional(),
      shortcutDone: z.boolean().optional(),
      firstImportDone: z.boolean().optional(),
      agentDone: z.boolean().optional(),
      dismissed: z.boolean().optional(),
    })
    .optional(),
  // AI (docs/ai.md §8): the switch, and the disclosure version the page showed. The use-case
  // accepts only the current version and stamps the time itself.
  aiEnabled: z.boolean().optional(),
  aiConsent: z.object({ version: z.string().min(1).max(64) }).optional(),
});

export async function updateProfileAction(input: unknown): Promise<ActionResult<ProfileView>> {
  const parsed = PROFILE.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const result = await mutate({
    action: 'update_profile',
    explain: profileRefusal,
    real: async (ctx) => access.updateProfile(ctx, parsed.data),
    fixture: async () => {
      const f = await import('@/dev/fixtures');
      const { aiConsent, ...settings } = parsed.data;
      return {
        ...f.profile,
        ...settings,
        onboarding: { ...f.profile.onboarding, ...settings.onboarding },
        aiConsent:
          aiConsent === undefined ? f.profile.aiConsent : { ...aiConsent, at: new Date().toISOString() },
        aiConsented:
          aiConsent === undefined
            ? f.profile.aiConsented
            : aiConsent.version === f.profile.aiDisclosureVersion,
      };
    },
  });
  if (result.ok) refresh();
  return result;
}

export async function createDeviceAction(name: unknown): Promise<ActionResult<CreatedSecret<DeviceView>>> {
  const parsed = NAME.safeParse(name);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const result = await mutate({
    action: 'create_device',
    real: async (ctx) => access.createDevice(ctx, parsed.data),
    fixture: async () => {
      const f = await import('@/dev/fixtures');
      return {
        item: {
          ...f.sampleDevice,
          id: crypto.randomUUID(),
          name: parsed.data,
          lastUsedAt: null,
          smsCount: 0,
        },
        token: f.FIXTURE_DEVICE_TOKEN,
      };
    },
    target: (r) => ({ type: 'device', id: r.item.id }),
  });
  if (result.ok) refresh();
  return result;
}

/**
 * A new token for a device that has never sent anything: the Shortcut guide sets up the device its
 * setup made instead of making a second one (D-056). The old token stops working.
 */
export async function reissueDeviceTokenAction(
  id: unknown,
): Promise<ActionResult<CreatedSecret<DeviceView>>> {
  const parsed = ID.safeParse(id);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const result = await mutate({
    action: 'reissue_device_token',
    real: async (ctx) => access.reissueDeviceToken(ctx, parsed.data),
    fixture: async () => {
      const f = await import('@/dev/fixtures');
      const device = f.devices.find((d) => d.id === parsed.data) ?? f.sampleDevice;
      return {
        item: { ...device, id: parsed.data, lastUsedAt: null, smsCount: 0 },
        token: f.FIXTURE_DEVICE_TOKEN,
      };
    },
    target: (r) => ({ type: 'device', id: r.item.id }),
  });
  if (result.ok) refresh();
  return result;
}

export async function revokeDeviceAction(id: unknown): Promise<ActionResult<null>> {
  const parsed = ID.safeParse(id);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const result = await mutate({
    action: 'revoke_device',
    real: async (ctx) => {
      await access.revokeDevice(ctx, parsed.data);
      return null;
    },
    fixture: () => null,
    target: () => ({ type: 'device', id: parsed.data }),
  });
  if (result.ok) refresh();
  return result;
}

/** As the app API's POST /v1/agent-tokens: an expiry of 1 to 365 days, or none (never). */
const AGENT_TOKEN = z.object({
  name: NAME,
  scope: z.enum(['read', 'read_write']),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
});
const DAY_MS = 86_400_000;

export async function createAgentTokenAction(
  input: unknown,
): Promise<ActionResult<CreatedSecret<AgentTokenView>>> {
  const parsed = AGENT_TOKEN.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const { name, scope } = parsed.data;
  const expiresInDays = parsed.data.expiresInDays ?? null;
  const result = await mutate({
    action: 'create_agent_token',
    real: async (ctx) => access.createAgentToken(ctx, { name, scope, expiresInDays }),
    fixture: async () => {
      const f = await import('@/dev/fixtures');
      const now = new Date(f.FIXTURE_NOW);
      return {
        item: {
          ...f.sampleAgentToken,
          id: crypto.randomUUID(),
          name,
          scope,
          createdAt: now.toISOString(),
          lastUsedAt: null,
          expiresAt:
            expiresInDays === null ? null : new Date(now.getTime() + expiresInDays * DAY_MS).toISOString(),
        },
        token: f.FIXTURE_AGENT_TOKEN,
      };
    },
    target: (r) => ({ type: 'agent_token', id: r.item.id }),
    detail: { scope },
  });
  if (result.ok) refresh();
  return result;
}

export async function revokeAgentTokenAction(id: unknown): Promise<ActionResult<null>> {
  const parsed = ID.safeParse(id);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const result = await mutate({
    action: 'revoke_agent_token',
    real: async (ctx) => {
      await access.revokeAgentToken(ctx, parsed.data);
      return null;
    },
    fixture: () => null,
    target: () => ({ type: 'agent_token', id: parsed.data }),
  });
  if (result.ok) refresh();
  return result;
}

export async function revokeGrantAction(id: unknown): Promise<ActionResult<null>> {
  const parsed = ID.safeParse(id);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const result = await mutate({
    action: 'revoke_oauth_grant',
    real: async (ctx) => {
      await access.revokeOAuthGrant(ctx, parsed.data);
      return null;
    },
    fixture: () => null,
    target: () => ({ type: 'oauth_grant', id: parsed.data }),
  });
  if (result.ok) refresh();
  return result;
}

const GRANT = z.object({
  clientId: z.string().min(1).max(100),
  clientName: z.string().max(200).nullable(),
  scope: z.enum(['read', 'read_write']),
});

/** Records which Nett scope an OAuth client gets, before the consent is approved at Supabase. */
export async function recordGrantAction(input: unknown): Promise<ActionResult<OAuthGrantView>> {
  const parsed = GRANT.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  return mutate({
    action: 'oauth_consent',
    real: async (ctx) => access.upsertOAuthGrant(ctx, parsed.data),
    fixture: async () => {
      const f = await import('@/dev/fixtures');
      return { ...f.sampleGrant, ...parsed.data };
    },
    detail: { scope: parsed.data.scope },
  });
}
