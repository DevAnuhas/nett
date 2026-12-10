// oxlint-disable import/max-dependencies -- Settings loads every section's data together, one loader per section
/** Profile, devices, agent access and the audit log (access.ts, platform builder). */
import 'server-only';
import type { AccountKind } from '@nett/core/types.ts';
import { access, accounts, ai, capture, formats, workspace } from '@nett/server';
import type { MemoryFact } from '@nett/server/contracts-ai.ts';
import type { BankSmsCapture } from '@nett/server/contracts-capture.ts';
import { withinTime } from '@nett/server/deadline.ts';
import type { StartOverLineText } from '@nett/server/workspace.ts';
import type {
  AgentTokenView,
  AuditEntryView,
  DeviceView,
  OAuthGrantView,
  ProfileView,
} from '@nett/server/contracts.ts';
import { FIXTURE_PASSKEYS, passkeyItem } from '@/lib/auth/passkey-items';
import type { PasskeysRead } from '@/lib/auth/passkey-items';
import { READ_ACQUIRE_TIMEOUT_MS } from '@/lib/server/db';
import { logServerError } from '@/lib/server/log';
import { LEARNING_OFF } from '@/lib/settings/learn-sms';
import type { UnreadSmsView } from '@/lib/settings/learn-sms';
import { smsSendersView } from '@/lib/settings/sms-senders';
import type { SmsSendersView } from '@/lib/settings/sms-senders';
import { createSupabaseServer } from '@/lib/supabase/server';
import { toUiError } from '@/lib/ui-error';
import { loadBalances } from './home';
import { getViewer } from './viewer';
import { fixtureLoaded, load } from './load';
import type { Loaded } from './load';

export async function loadProfile(): Promise<Loaded<ProfileView>> {
  return load({
    name: 'settings.profile',
    real: async (ctx) => access.getProfile(ctx),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      if (scenario === 'demo') return f.demoProfile;
      return scenario === 'empty' ? f.newProfile : f.profile;
    },
  });
}

export async function loadDevices(): Promise<Loaded<DeviceView[]>> {
  return load({
    name: 'settings.devices',
    real: async (ctx) => access.listDevices(ctx),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty' ? [] : f.devices;
    },
  });
}

export async function loadBankSmsCapture(): Promise<Loaded<BankSmsCapture>> {
  return load({
    name: 'settings.capture',
    real: capture.bankSmsCapture,
    fixture: () => ({ devices: [], lastCaptureAt: null, lastTestAt: null }),
  });
}

/** What a sender can be bound to (`bindSmsSender`): a bank account or a card. */
const SENDER_ACCOUNT_KINDS: AccountKind[] = ['bank', 'credit_card'];

/**
 * The senders the person bound (D-132), each named by its account (archived ones too, so the list
 * says why a sender is not read), and the live bank accounts and cards a sender can be added for.
 */
export async function loadSmsSenders(): Promise<Loaded<SmsSendersView>> {
  return load({
    name: 'settings.smsSenders',
    real: async (ctx) => {
      const senders = await formats.listSmsSenders(ctx);
      const places = await accounts.listAccounts(ctx, { kinds: SENDER_ACCOUNT_KINDS, includeArchived: true });
      return smsSendersView(senders, places, await formats.statementAccounts(ctx));
    },
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      const places =
        scenario === 'empty' ? [] : f.accounts.filter((a) => SENDER_ACCOUNT_KINDS.includes(a.kind));
      const live = places.filter((p) => !p.archived).map(({ id, name }) => ({ id, name }));
      return smsSendersView([], places, live);
    },
  });
}

/**
 * The bound senders' messages Nett couldn't read, newest first, to learn the wording of (D-131).
 * While learning is off nothing is read: Settings then shows no trigger. `learningOn` is the switch
 * (tests pass their own).
 */
export async function loadUnreadSms(
  learningOn: () => boolean = formats.formatLearningOn,
): Promise<Loaded<UnreadSmsView>> {
  if (!learningOn()) return { ok: true, data: LEARNING_OFF };
  return load({
    name: 'settings.unreadSms',
    real: async (ctx) => ({ learningOn: true, messages: await formats.unreadBoundSms(ctx) }),
    // Fixture mode stores no messages, so there is nothing to learn.
    fixture: () => ({ learningOn: true, messages: [] }),
  });
}

export async function loadAgentAccess(): Promise<
  Loaded<{ tokens: AgentTokenView[]; grants: OAuthGrantView[] }>
> {
  return load({
    name: 'settings.agents',
    real: async (ctx) => ({
      tokens: await access.listAgentTokens(ctx),
      grants: await access.listOAuthGrants(ctx),
    }),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty'
        ? { tokens: [], grants: [] }
        : { tokens: f.agentTokens, grants: f.oauthGrants };
    },
  });
}

export async function loadAudit(limit = 50): Promise<Loaded<AuditEntryView[]>> {
  return load({
    name: 'settings.audit',
    real: async (ctx) => access.listAudit(ctx, { limit }),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty' ? [] : f.audit;
    },
  });
}

export async function loadMemory(): Promise<Loaded<MemoryFact[]>> {
  return load({ name: 'settings.memory', real: ai.listMemory, fixture: () => [] });
}

/** Start over's Deletes lines with what each holds today ("1,204 transactions"), counts only. */
export async function loadStartOverCounts(): Promise<Loaded<StartOverLineText[]>> {
  return load({
    name: 'settings.startOver',
    real: async (ctx) => workspace.startOverCountText(await workspace.countStartOverThings(ctx)),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return workspace.startOverCountText(scenario === 'empty' ? f.noStartOverThings : f.startOverThings);
    },
  });
}

/**
 * How long Settings waits for its passkeys: the 8 s its section reads wait for a database
 * connection, so a Supabase Auth that does not answer never holds the whole page.
 */
export const PASSKEY_READ_TIMEOUT_MS = READ_ACQUIRE_TIMEOUT_MS;

/** Supabase Auth's answer to `GET /passkeys` (`auth.passkey.list()`). */
type PasskeyListAnswer =
  | { data: Parameters<typeof passkeyItem>[0][]; error: null }
  | { data: null; error: Error };

/**
 * The passkeys `list` answers, given up on after `ms` with "could not load": the section says so,
 * and the rest of Settings renders. supabase-js takes no signal for this call, so a late answer is
 * not cancelled, only dropped.
 */
export async function readPasskeys(
  list: () => Promise<PasskeyListAnswer>,
  ms: number,
): Promise<PasskeysRead> {
  try {
    const { data, error } = await withinTime(
      async () => list(),
      ms,
      () => new Error(`no Supabase Auth answer within ${ms} ms`),
    );
    if (error !== null) throw error;
    return { ok: true, data: data.map((passkey) => passkeyItem(passkey)) };
  } catch (error) {
    logServerError('settings.passkeys', error);
    return { ok: false, error: toUiError(error) };
  }
}

/** This request's own passkeys, from Supabase Auth: the session's access token, in its cookies. */
async function listOwnPasskeys(): Promise<PasskeyListAnswer> {
  const supabase = await createSupabaseServer();
  return supabase.auth.passkey.list();
}

/**
 * The signed-in person's passkeys, read with the rest of Settings so the section is final when it
 * shows: a skeleton that the list, or its absence, replaced after a network call moved every section
 * below it (J16). Supabase Auth answers for the session's own user, from the access token in this
 * request's cookies, exactly as the browser's call does: no user id from input, and no other key.
 */
export async function loadPasskeys(): Promise<PasskeysRead> {
  const viewer = await getViewer();
  if (viewer.kind === 'fixture') {
    return fixtureLoaded(viewer, (scenario) => (scenario === 'empty' ? [] : [...FIXTURE_PASSKEYS]));
  }
  return readPasskeys(listOwnPasskeys, PASSKEY_READ_TIMEOUT_MS);
}

/** Everything the Settings page shows, loaded together. Each part fails on its own. */
export async function loadSettings() {
  const [
    viewer,
    profile,
    places,
    devices,
    agents,
    audit,
    startOver,
    bankSms,
    smsSenders,
    unreadSms,
    memory,
    passkeys,
  ] = await Promise.all([
    getViewer(),
    loadProfile(),
    loadBalances(),
    loadDevices(),
    loadAgentAccess(),
    loadAudit(),
    loadStartOverCounts(),
    loadBankSmsCapture(),
    loadSmsSenders(),
    loadUnreadSms(),
    loadMemory(),
    loadPasskeys(),
  ]);
  return {
    viewer,
    profile,
    places,
    devices,
    agents,
    audit,
    startOver,
    bankSms,
    smsSenders,
    unreadSms,
    memory,
    passkeys,
  };
}
