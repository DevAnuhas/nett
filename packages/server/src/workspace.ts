/**
 * Start over (docs/DECISIONS.md, ARCHITECTURE.md §8.1): wipe the owner's ledger and begin counting
 * from a chosen day. One transaction, through RLS's owner (nett.reset_my_workspace).
 *
 * Kept: who the owner is and how they reach nett (profile settings, phones, agent tokens, connected
 * apps, alert subscriptions, the activity log). Everything else is wiped, and the system places
 * and categories come back as for a new user. Stored statement files and receipt photos are
 * removed by the caller after the commit (platform/demo-storage.ts removeOwnerObjects).
 */
import { dateInZone } from '@nett/core/ledger/dates.ts';
import type { Ctx } from './db.ts';
import type { ResetWorkspaceInput, ResetWorkspaceResult, WorkspaceCounts } from './contracts.ts';
import { NettError } from './errors.ts';
import { loadProfile } from './engine/places.ts';
import { requireTrackFrom } from './platform/validate.ts';

type Reset = 'wiped' | 'kept';

/**
 * Every owner table and what a reset does with it, in plain words for the confirmation screen.
 * The database decides (nett.workspace_kept_tables); a DB test fails when this list and the
 * schema disagree, so a new table is classified on purpose.
 */
export const WORKSPACE_TABLES: Record<string, { reset: Reset; what: string }> = {
  accounts: { reset: 'wiped', what: 'Your accounts, categories and people' },
  account_aliases: { reset: 'wiped', what: 'Your accounts, categories and people' },
  transactions: { reset: 'wiped', what: 'Every transaction' },
  ledger_lines: { reset: 'wiped', what: 'Every transaction' },
  transaction_links: { reset: 'wiped', what: 'Every transaction' },
  evidence: { reset: 'wiped', what: 'Every transaction' },
  fx_rates: { reset: 'wiped', what: 'Every transaction' },
  originals: { reset: 'wiped', what: 'Statements and SMS sent to nett, with their files and photos' },
  statement_imports: { reset: 'wiped', what: 'Statements and SMS sent to nett, with their files and photos' },
  statement_rows: { reset: 'wiped', what: 'Statements and SMS sent to nett, with their files and photos' },
  sms_events: { reset: 'wiped', what: 'Statements and SMS sent to nett, with their files and photos' },
  checkpoints: { reset: 'wiped', what: 'Statements and SMS sent to nett, with their files and photos' },
  questions: { reset: 'wiped', what: 'Questions and rules' },
  rules: { reset: 'wiped', what: 'Questions and rules' },
  fee_patterns: { reset: 'wiped', what: 'Questions and rules' },
  plan_settings: {
    reset: 'wiped',
    what: 'Your plan: savings, caps, shared bills, income, goals and projects',
  },
  category_caps: {
    reset: 'wiped',
    what: 'Your plan: savings, caps, shared bills, income, goals and projects',
  },
  shared_bill_templates: {
    reset: 'wiped',
    what: 'Your plan: savings, caps, shared bills, income, goals and projects',
  },
  income_profiles: {
    reset: 'wiped',
    what: 'Your plan: savings, caps, shared bills, income, goals and projects',
  },
  pay_cycles: { reset: 'wiped', what: 'Your plan: savings, caps, shared bills, income, goals and projects' },
  goals: { reset: 'wiped', what: 'Your plan: savings, caps, shared bills, income, goals and projects' },
  projects: { reset: 'wiped', what: 'Your plan: savings, caps, shared bills, income, goals and projects' },
  holdings: { reset: 'wiped', what: 'Investments, their prices and cash counts' },
  holding_prices: { reset: 'wiped', what: 'Investments, their prices and cash counts' },
  cash_counts: { reset: 'wiped', what: 'Investments, their prices and cash counts' },
  notifications: { reset: 'wiped', what: 'Alerts already sent' },
  profiles: { reset: 'kept', what: 'Your sign-in, passkeys and settings' },
  devices: { reset: 'kept', what: 'Phones that forward SMS, with their tokens' },
  ingest_rate: { reset: 'kept', what: 'Phones that forward SMS, with their tokens' },
  agent_tokens: { reset: 'kept', what: 'Agent tokens and connected apps' },
  oauth_grants: { reset: 'kept', what: 'Agent tokens and connected apps' },
  push_subscriptions: { reset: 'kept', what: 'Alerts on your devices' },
  apns_tokens: { reset: 'kept', what: 'Alerts on your devices' },
  app_rate: { reset: 'kept', what: 'Your sign-in, passkeys and settings' },
  audit_log: { reset: 'kept', what: 'The activity log' },
};

/**
 * nett tables that belong to no owner: no workspace holds them, so a reset neither wipes nor keeps
 * them. A table added without an owner_id must be listed here, with why (a DB test fails until it
 * is): one keyed by something else would otherwise slip past every list.
 */
export const WORKSPACE_UNOWNED_TABLES: Readonly<Record<string, string>> = {
  auth_email_sends: 'when sign-in emails were sent, project-wide: no address, no user (D-046)',
};

/** What Start over deletes or keeps, in plain words, each once (the confirmation screen's lists). */
export function startOverList(reset: Reset): string[] {
  return [
    ...new Set(
      Object.values(WORKSPACE_TABLES)
        .filter((t) => t.reset === reset)
        .map((t) => t.what),
    ),
  ];
}

/** The default first day nett counts: the first of the month `today` (YYYY-MM-DD, owner's zone) is in. */
export function trackFromDefault(today: string): string {
  return `${today.slice(0, 7)}-01`;
}

/** The default first day for an instant, in the owner's zone. */
export function defaultTrackFrom(now: Date, timeZone: string): string {
  return trackFromDefault(dateInZone(now, timeZone));
}

/** Whether a reset keeps this table. One the list does not know is wiped, as the database does. */
function kept(table: string): boolean {
  return WORKSPACE_TABLES[table]?.reset === 'kept';
}

/** Rows per owner table, wiped or kept: a reset's dry run (no content). */
export async function workspaceCounts(ctx: Ctx): Promise<WorkspaceCounts> {
  const rows = await ctx.tx<{ table_name: string; row_count: string }[]>`
    select table_name, row_count from nett.my_workspace_counts()`;
  const counted = rows.map((r) => ({ table: r.table_name, rows: Number(r.row_count) }));
  return { wiped: counted.filter((c) => !kept(c.table)), kept: counted.filter((c) => kept(c.table)) };
}

async function assertNotDemo(ctx: Ctx): Promise<void> {
  const [row] = await ctx.tx<
    { is_demo: boolean }[]
  >`select is_demo from nett.profiles where owner_id = ${ctx.userId}`;
  if (row?.is_demo === true) {
    throw new NettError('permission_denied', 'Start over is not available in the demo workspace');
  }
}

/** Wipes the owner's ledger and counts from `trackFrom` on. Audited as `workspace.reset` (counts only). */
export async function resetWorkspace(ctx: Ctx, input: ResetWorkspaceInput): Promise<ResetWorkspaceResult> {
  const profile = await loadProfile(ctx);
  const trackFrom = requireTrackFrom(input.trackFrom, dateInZone(ctx.now, profile.timeZone));
  await assertNotDemo(ctx);
  const [row] = await ctx.tx<{ deleted: Record<string, unknown> }[]>`
    select nett.reset_my_workspace(${trackFrom}::date) as deleted`;
  const deleted = Object.fromEntries(Object.entries(row?.deleted ?? {}).map(([t, n]) => [t, Number(n)]));
  const deletedTotal = Object.values(deleted).reduce((sum, n) => sum + n, 0);
  await ctx.tx`
    insert into nett.audit_log (owner_id, actor_type, actor_id, actor_label, action, outcome, detail)
    values (${ctx.userId}, ${ctx.actor.type}, ${ctx.actor.id ?? null}, ${ctx.actor.label ?? null},
            'workspace.reset', 'ok', ${ctx.tx.json({ trackFrom, deletedTotal, deleted })})`;
  return { trackFrom, deleted, deletedTotal };
}
