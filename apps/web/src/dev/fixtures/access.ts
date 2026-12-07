/** Profile, devices, agent tokens, OAuth grants and the audit log. Synthetic only. */
import type { OAuthAuthorizationDetails } from '@supabase/supabase-js';
import { AI_DISCLOSURE_VERSION } from '@nett/core/ai-disclosure.ts';
import type {
  AgentTokenView,
  AuditEntryView,
  CashCountResult,
  DeviceView,
  OAuthGrantView,
  ProfileView,
} from '@nett/server/contracts.ts';
import type { StartOverThingCounts } from '@nett/server/workspace.ts';

export const profile: ProfileView = {
  userId: '0b3f1c2e-0000-4000-8000-000000000001',
  email: 'you@example.com',
  displayName: 'Dilan',
  baseCurrency: 'LKR',
  timeZone: 'Asia/Colombo',
  pushThresholdMajor: 10_000,
  digestHour: 20,
  cashCheckWeekday: 0,
  onboarding: {
    accountsDone: true,
    shortcutDone: false,
    firstImportDone: false,
    agentDone: false,
    dismissed: false,
    continued: { accountsDone: true, shortcutDone: false, firstImportDone: false, agentDone: false },
  },
  isDemo: false,
  trackFrom: '2026-12-01',
  aiEnabled: true,
  aiConsent: null,
  aiConsented: false,
  aiDisclosureVersion: AI_DISCLOSURE_VERSION,
};

/** The shared demo workspace (the 'demo' scenario): it never offers setup (D-034). */
export const demoProfile: ProfileView = { ...profile, isDemo: true };

/** A new owner (the 'empty' scenario): nothing set up yet. */
export const newProfile: ProfileView = {
  ...profile,
  displayName: null,
  onboarding: {
    accountsDone: false,
    shortcutDone: false,
    firstImportDone: false,
    agentDone: false,
    dismissed: false,
    continued: { accountsDone: false, shortcutDone: false, firstImportDone: false, agentDone: false },
  },
};

export const sampleDevice: DeviceView = {
  id: '0b3f1c2e-0010-4000-8000-000000000001',
  name: 'iPhone 15',
  tokenPrefix: 'nett_dev_4kQ2',
  createdAt: '2026-08-03T18:00:00+05:30',
  lastUsedAt: '2026-12-02T08:41:12+05:30',
  revokedAt: null,
  smsCount: 412,
};
/** Added in Settings, not used by any shortcut yet: the guide linked to it re-issues its token. */
export const unusedDevice: DeviceView = {
  id: '0b3f1c2e-0010-4000-8000-000000000002',
  name: 'iPhone 14 Pro',
  tokenPrefix: 'nett_dev_9TzM',
  createdAt: '2026-12-03T21:10:00+05:30',
  lastUsedAt: null,
  revokedAt: null,
  smsCount: 0,
};
// iPhone 15 first: the guide starts on it, and the connect-iphone screenshots expect that.
export const devices: DeviceView[] = [sampleDevice, unusedDevice];

export const sampleAgentToken: AgentTokenView = {
  id: '0b3f1c2e-0011-4000-8000-000000000001',
  name: 'Claude Code',
  scope: 'read_write',
  tokenPrefix: 'nett_pat_Zt8m',
  createdAt: '2026-09-12T21:30:00+05:30',
  lastUsedAt: '2026-12-01T22:04:51+05:30',
  expiresAt: null,
  revokedAt: null,
};
export const agentTokens: AgentTokenView[] = [
  sampleAgentToken,
  {
    id: '0b3f1c2e-0011-4000-8000-000000000002',
    name: 'Budget dashboard',
    scope: 'read',
    tokenPrefix: 'nett_pat_p3Xa',
    createdAt: '2026-10-02T10:00:00+05:30',
    lastUsedAt: null,
    expiresAt: '2027-01-01T00:00:00+05:30',
    revokedAt: null,
  },
];

export const sampleGrant: OAuthGrantView = {
  id: '0b3f1c2e-0012-4000-8000-000000000001',
  clientId: '0b3f1c2e-0013-4000-8000-000000000001',
  clientName: 'Sample Assistant',
  scope: 'read',
  createdAt: '2026-11-15T14:00:00+05:30',
  lastUsedAt: '2026-12-01T07:30:00+05:30',
  revokedAt: null,
};
export const oauthGrants: OAuthGrantView[] = [sampleGrant];

/** A new connection request from the sample assistant, as Supabase Auth's OAuth server describes it. */
export function oauthAuthorization(authorizationId: string): OAuthAuthorizationDetails {
  return {
    authorization_id: authorizationId,
    redirect_uri: 'https://assistant.example.com/callback',
    client: {
      id: sampleGrant.clientId,
      name: 'Sample Assistant',
      uri: 'https://assistant.example.com',
      logo_uri: '',
    },
    user: { id: profile.userId, email: 'you@example.com' },
    scope: 'openid email',
  };
}

export const audit: AuditEntryView[] = [
  {
    id: 9006,
    at: '2026-12-02T08:41:12+05:30',
    actorType: 'device',
    actorLabel: 'iPhone 15',
    action: 'ingest.sms',
    targetType: 'transaction',
    targetId: null,
    outcome: 'ok',
  },
  // The row that once read "Nett: Scheduler" over "cron.demo_reset".
  {
    id: 9007,
    at: '2026-12-02T03:00:00+05:30',
    actorType: 'system',
    actorLabel: 'Scheduler',
    action: 'cron.demo_reset',
    targetType: null,
    targetId: null,
    outcome: 'ok',
  },
  {
    id: 9005,
    at: '2026-12-01T22:04:51+05:30',
    actorType: 'agent_token',
    actorLabel: 'Claude Code',
    action: 'mcp.get_balances',
    targetType: null,
    targetId: null,
    outcome: 'ok',
  },
  {
    id: 9004,
    at: '2026-12-01T22:04:40+05:30',
    actorType: 'agent_token',
    actorLabel: 'Claude Code',
    action: 'mcp.resolve_question',
    targetType: 'question',
    targetId: null,
    outcome: 'ok',
  },
  {
    id: 9003,
    at: '2026-12-01T19:12:03+05:30',
    actorType: 'web',
    actorLabel: null,
    action: 'web.answer_question',
    targetType: 'question',
    targetId: null,
    outcome: 'ok',
  },
  {
    id: 9002,
    at: '2026-12-01T07:30:00+05:30',
    actorType: 'oauth',
    actorLabel: 'Sample Assistant',
    action: 'mcp.add_rule',
    targetType: null,
    targetId: null,
    outcome: 'denied',
  },
  {
    id: 9001,
    at: '2026-11-30T09:02:00+05:30',
    actorType: 'web',
    actorLabel: null,
    action: 'web.import_statement',
    targetType: 'statement_import',
    targetId: null,
    outcome: 'ok',
  },
];

/** Shown once after "Create device token" / "Create token" (dev only). */
export const FIXTURE_DEVICE_TOKEN = 'nett_dev_SYNTHETICtokenOnlyForDesignAbc';
export const FIXTURE_AGENT_TOKEN = 'nett_pat_SYNTHETICtokenOnlyForDesignScreens01';

/** What recordCashCount would return for a count against the fixture's expected Rs 3,250.00. */
export function cashCountFor(countedMinor: number): CashCountResult {
  const expected = 325_000;
  return {
    countId: crypto.randomUUID(),
    expected: { minor: expected, currency: 'LKR' },
    counted: { minor: countedMinor, currency: 'LKR' },
    gap: { minor: expected - countedMinor, currency: 'LKR' },
    transactionId: expected === countedMinor ? null : crypto.randomUUID(),
  };
}

/** What Start over would delete in the sample workspace, counted in things (synthetic). */
export const startOverThings: StartOverThingCounts = {
  account: 4,
  category: 2,
  person: 3,
  transaction: 1204,
  statement: 6,
  text: 412,
  photo: 9,
  question: 7,
  rule: 3,
  cap: 2,
  shared_bill: 1,
  income_source: 1,
  goal: 2,
  project: 1,
  investment: 2,
  cash_count: 5,
  alert: 40,
  recurring_charge: 2,
};

/** A new workspace: nothing of the owner's own to delete. */
export const noStartOverThings: StartOverThingCounts = {
  account: 0,
  category: 0,
  person: 0,
  transaction: 0,
  statement: 0,
  text: 0,
  photo: 0,
  question: 0,
  rule: 0,
  cap: 0,
  shared_bill: 0,
  income_source: 0,
  goal: 0,
  project: 0,
  investment: 0,
  cash_count: 0,
  alert: 0,
  recurring_charge: 0,
};
