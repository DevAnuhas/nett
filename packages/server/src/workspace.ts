/**
 * Start over (docs/DECISIONS.md, ARCHITECTURE.md §8.1): wipe the owner's ledger and begin counting
 * from a chosen day. One transaction, through RLS's owner (nett.reset_my_workspace).
 *
 * Kept: who the owner is and how they reach Nett (profile settings, phones, agent tokens, connected
 * apps, alert subscriptions, the activity log). Everything else is wiped, and the system places
 * and categories come back as for a new user. Stored statement files and receipt photos are
 * removed by the caller after the commit (platform/demo-storage.ts removeOwnerObjects).
 */
import { countText } from '@nett/core/count-text.ts';
import type { Noun } from '@nett/core/count-text.ts';
import { dateInZone } from '@nett/core/ledger/dates.ts';
import type { Ctx } from './db.ts';
import { writeAuditRow } from './db.ts';
import type { ResetWorkspaceInput, ResetWorkspaceResult, WorkspaceCounts } from './contracts.ts';
import { NettError } from './errors.ts';
import { loadProfile, MONEY_KINDS } from './engine/places.ts';
import { requireTrackFrom } from './platform/validate.ts';
import { SHOWN_IMPORTS_CONDITION } from './engine/import-result.ts';

type Reset = 'wiped' | 'kept';

/**
 * The things a person counts that Start over deletes, in the order its lines say them. Each is
 * named on the table that holds it (WORKSPACE_TABLES `things`) and counted by countStartOverThings.
 */
export const START_OVER_THINGS = [
  'account',
  'category',
  'person',
  'transaction',
  'statement',
  'text',
  'photo',
  'question',
  'rule',
  'cap',
  'shared_bill',
  'income_source',
  'goal',
  'project',
  'investment',
  'cash_count',
  'alert',
  'recurring_charge',
] as const;

export type StartOverThing = (typeof START_OVER_THINGS)[number];

/** How many of each thing Start over would delete. */
export type StartOverThingCounts = Readonly<Record<StartOverThing, number>>;

interface Thing {
  thing: StartOverThing;
  noun: Noun;
}

interface TableReset {
  reset: Reset;
  /** The confirmation screen's line for the table, in plain words (several tables share one). */
  what: string;
  /** What its rows are, as a person counts them, for the line's count ("1,204 transactions"). */
  things?: readonly Thing[];
}

function thing(name: StartOverThing, one: string, many: string): Thing {
  return { thing: name, noun: { one, many } };
}

const PLACES = 'Your accounts, categories and people';
const LEDGER = 'Every transaction';
const SOURCES = 'Statements and SMS sent to Nett, with their files and photos';
const QUESTIONS = 'Questions and rules';
const PLAN = 'Your plan: savings, caps, shared bills, income, goals and projects';
const INVESTMENTS = 'Investments, their prices and cash counts';
const SIGN_IN = 'Your sign-in, passkeys and settings';
const PHONES = 'Phones that forward SMS, with their tokens';
const AGENTS = 'Agent tokens and connected apps';
const ALERTS_ON = 'Alerts on your devices';
const SUBSCRIPTION = 'Your subscription status';
const NEWS = 'Whether Nett sends you news, and when you said so';

/**
 * Every owner table and what a reset does with it, in plain words for the confirmation screen.
 * The database decides (nett.workspace_kept_tables); a DB test fails when this list and the
 * schema disagree, so a new table is classified on purpose. Link and detail tables (lines,
 * evidence, statement rows, aliases, prices, …) name no thing: they are parts of one.
 */
export const WORKSPACE_TABLES: Readonly<Record<string, TableReset>> = {
  accounts: {
    reset: 'wiped',
    what: PLACES,
    things: [
      thing('account', 'account', 'accounts'),
      thing('category', 'category', 'categories'),
      thing('person', 'person', 'people'),
    ],
  },
  account_aliases: { reset: 'wiped', what: PLACES },
  transactions: {
    reset: 'wiped',
    what: LEDGER,
    things: [thing('transaction', 'transaction', 'transactions')],
  },
  ledger_lines: { reset: 'wiped', what: LEDGER },
  transaction_links: { reset: 'wiped', what: LEDGER },
  evidence: { reset: 'wiped', what: LEDGER },
  fx_rates: { reset: 'wiped', what: LEDGER },
  statement_imports: {
    reset: 'wiped',
    what: SOURCES,
    things: [thing('statement', 'statement', 'statements')],
  },
  originals: {
    reset: 'wiped',
    what: SOURCES,
    things: [thing('text', 'text', 'texts'), thing('photo', 'photo', 'photos')],
  },
  statement_rows: { reset: 'wiped', what: SOURCES },
  // Learned statement layouts (D-131): layout only, learned from the files they came with.
  learned_formats: { reset: 'wiped', what: SOURCES },
  // A bank’s SMS sender, bound by the person to an account (D-132).
  sms_senders: { reset: 'wiped', what: SOURCES },
  bank_feed_sources: { reset: 'wiped', what: SOURCES },
  bank_feed_events: { reset: 'wiped', what: SOURCES },
  bank_feed_batches: { reset: 'wiped', what: SOURCES },
  sms_events: { reset: 'wiped', what: SOURCES },
  checkpoints: { reset: 'wiped', what: SOURCES },
  questions: { reset: 'wiped', what: QUESTIONS, things: [thing('question', 'question', 'questions')] },
  rules: { reset: 'wiped', what: QUESTIONS, things: [thing('rule', 'rule', 'rules')] },
  fee_patterns: { reset: 'wiped', what: QUESTIONS },
  // AI (docs/ai.md §13.11): proposals, decisions, jobs, the calls' log and what Nett remembers go
  // with the questions they came from. Phase C gives remembered facts their own words and count.
  ai_proposals: { reset: 'wiped', what: QUESTIONS },
  ai_decisions: { reset: 'wiped', what: QUESTIONS },
  ai_jobs: { reset: 'wiped', what: QUESTIONS },
  ai_calls: { reset: 'wiped', what: QUESTIONS },
  memory_facts: { reset: 'wiped', what: QUESTIONS },
  memory_fact_people: { reset: 'wiped', what: QUESTIONS },
  plan_settings: { reset: 'wiped', what: PLAN },
  category_caps: { reset: 'wiped', what: PLAN, things: [thing('cap', 'cap', 'caps')] },
  shared_bill_templates: {
    reset: 'wiped',
    what: PLAN,
    things: [thing('shared_bill', 'shared bill', 'shared bills')],
  },
  income_profiles: {
    reset: 'wiped',
    what: PLAN,
    things: [thing('income_source', 'income source', 'income sources')],
  },
  pay_cycles: { reset: 'wiped', what: PLAN },
  goals: { reset: 'wiped', what: PLAN, things: [thing('goal', 'goal', 'goals')] },
  projects: { reset: 'wiped', what: PLAN, things: [thing('project', 'project', 'projects')] },
  holdings: { reset: 'wiped', what: INVESTMENTS, things: [thing('investment', 'investment', 'investments')] },
  holding_prices: { reset: 'wiped', what: INVESTMENTS },
  cash_counts: {
    reset: 'wiped',
    what: INVESTMENTS,
    things: [thing('cash_count', 'cash count', 'cash counts')],
  },
  notifications: { reset: 'wiped', what: 'Alerts already sent', things: [thing('alert', 'alert', 'alerts')] },
  recurring_charges: {
    reset: 'wiped',
    what: 'Recurring charge decisions',
    things: [thing('recurring_charge', 'recurring charge decision', 'recurring charge decisions')],
  },
  profiles: { reset: 'kept', what: SIGN_IN },
  devices: { reset: 'kept', what: PHONES },
  ingest_rate: { reset: 'kept', what: PHONES },
  agent_tokens: { reset: 'kept', what: AGENTS },
  oauth_grants: { reset: 'kept', what: AGENTS },
  push_subscriptions: { reset: 'kept', what: ALERTS_ON },
  apns_tokens: { reset: 'kept', what: ALERTS_ON },
  app_rate: { reset: 'kept', what: SIGN_IN },
  audit_log: { reset: 'kept', what: 'The activity log' },
  // The subscription as RevenueCat last reported it (docs/billing.md §3): not workspace data.
  entitlements: { reset: 'kept', what: SUBSCRIPTION },
  // The news consent record (docs/email.md, D-188): the person's choice, not workspace data.
  news_subscribers: { reset: 'kept', what: NEWS },
  news_consents: { reset: 'kept', what: NEWS },
};

/**
 * `nett` tables that belong to no owner: no workspace holds them, so a reset neither wipes nor keeps
 * them. A table added without an owner_id must be listed here, with why (a DB test fails until it
 * is): one keyed by something else would otherwise slip past every list.
 */
export const WORKSPACE_UNOWNED_TABLES: Readonly<Record<string, string>> = {
  auth_email_sends: 'when sign-in emails were sent, project-wide: no address, no user (D-046)',
  storage_sweeps: 'runs of the stored-file clean-up: counts, and only gone owners’ ids (D-119)',
  merchant_logo_sources: 'reviewed public merchant identities without workspace or transaction data',
  merchant_logo_assets: 'reviewed raster copies from public merchant sources',
  apns_registration_fences: 'hashed ordering keys for push bindings, with no owner or raw token',
  // AI (docs/ai.md §13.9): Nett's, not a person's. Reached only through security-definer functions.
  admins:
    'who may open the admin panel: keyed by user, granted by migration or operator, gone with the account',
  ai_settings: "Nett's one AI switch and daily spend cap",
  ai_spend_daily: "Nett's AI spend per day, across every owner",
  ai_daily_stats: 'the AI log per day, model and version: counts only, so it outlives account deletion',
  ai_budget_reservations: 'project-wide spend reservations without source text or owner identifiers',
  // Billing and the hourly jobs (docs/billing.md, D-180): reached only through security-definer functions.
  billing_events: 'RevenueCat webhook events: id, type, environment and outcome, no person',
  billing_daily: 'billing counts per day (read errors, trials started and converted), no person',
  job_runs: 'runs of the hourly jobs: outcome and counts only',
  deletion_followups:
    'what a deleted account left at RevenueCat, Resend or Apple, keyed by its id (and, for Resend, its addresses) until cleaned up',
  // News (docs/email.md, D-188, D-189): reached only through security-definer functions.
  news_pending:
    'footer signups waiting for their confirmation: the address only until it is confirmed, hashes, 7 days',
  news_daily: 'news sends, bounces and complaints per day: counts only, no address',
  news_resend_events: 'Resend webhook deliveries already applied: their ids only, 3 days',
  news_address_withdrawals:
    'addresses Resend reported an unsubscribe, bounce or complaint for: their hashes only, a year',
  news_contact_tombstones: 'Resend contacts a deletion is removing: their ids only, 30 days',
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

/** One line of what Start over deletes, and what it holds today: "1,204 transactions"; null when nothing. */
export interface StartOverLineText {
  label: string;
  summary: string | null;
}

/** Each line of startOverList('wiped'), in its order, with the counts of the things its tables hold. Pure. */
export function startOverCountText(counts: StartOverThingCounts): StartOverLineText[] {
  const tables = Object.values(WORKSPACE_TABLES).filter((t) => t.reset === 'wiped');
  return startOverList('wiped').map((label) => ({
    label,
    summary: countText(
      tables
        .filter((t) => t.what === label)
        .flatMap((t) => (t.things ?? []).map((x) => ({ noun: x.noun, n: counts[x.thing] }))),
    ),
  }));
}

/**
 * The same lines when their counts cannot be read: every line of startOverList('wiped'), in its
 * order, with `summary: null` (D-114: the lists still show, on the web and in the app). Pure.
 */
export function startOverUncountedText(): StartOverLineText[] {
  return startOverList('wiped').map((label) => ({ label, summary: null }));
}

/**
 * The spending categories every owner starts with (bootstrap_owner), which a reset brings back: not
 * the person's to lose, so not counted. A DB test holds it to a new owner's.
 */
export const NEW_OWNER_CATEGORIES = 15;

/**
 * How many of each thing the owner has that Start over would delete, through RLS (the owner's rows
 * only). Their own places: money accounts, categories (spending ones beyond the ones every owner
 * starts with, and income ones no income source uses: an income source is counted with the plan),
 * and people; never the system places a reset brings back. Texts are the SMS stored (the declined and
 * cancelled alerts among them are not counted twice); photos are receipts.
 */
export async function countStartOverThings(ctx: Ctx): Promise<StartOverThingCounts> {
  const [row] = await ctx.tx<StartOverThingCounts[]>`
    select
      (select count(*) from nett.accounts
        where kind = any(${[...MONEY_KINDS]}::nett.account_kind[]) and system_role is null)::int as account,
      (greatest((select count(*) from nett.accounts where kind = 'expense' and system_role is null)
                - ${NEW_OWNER_CATEGORIES}, 0)
       + (select count(*) from nett.accounts a
          where a.kind = 'income' and a.system_role is null
            and not exists (select 1 from nett.income_profiles p where p.account_id = a.id)))::int as category,
      (select count(*) from nett.accounts where kind = 'person')::int as person,
      (select count(*) from nett.transactions)::int as transaction,
      (select count(*) from nett.statement_imports i where ${ctx.tx.unsafe(SHOWN_IMPORTS_CONDITION)})::int as statement,
      (select count(*) from nett.originals where kind = 'sms')::int as text,
      (select count(*) from nett.originals where kind = 'photo')::int as photo,
      (select count(*) from nett.questions)::int as question,
      (select count(*) from nett.rules)::int as rule,
      (select count(*) from nett.category_caps)::int as cap,
      (select count(*) from nett.shared_bill_templates)::int as shared_bill,
      (select count(*) from nett.income_profiles)::int as income_source,
      (select count(*) from nett.goals)::int as goal,
      (select count(*) from nett.projects)::int as project,
      (select count(*) from nett.holdings)::int as investment,
      (select count(*) from nett.cash_counts)::int as cash_count,
      (select count(*) from nett.notifications)::int as alert,
      (select count(*) from nett.recurring_charges)::int as recurring_charge`;
  // One column per thing: a thing added to START_OVER_THINGS without its count fails here, loudly.
  const missing = START_OVER_THINGS.filter((name) => typeof row?.[name] !== 'number');
  if (row === undefined || missing.length > 0) {
    throw new TypeError(`countStartOverThings: no count for ${missing.join(', ')}`);
  }
  return { ...row };
}

/** The default first day Nett counts: the first of the month `today` (YYYY-MM-DD, owner's zone) is in. */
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

/**
 * Start over at most this many times per owner in the last hour, whoever starts it (the web, the
 * app, the operator script): each reset wipes and rebuilds the whole workspace and walks the stored
 * files.
 */
export const RESETS_PER_HOUR = 3;

const HOUR_SECONDS = 3600;

/**
 * Locks the owner's profile row for the rest of the transaction. Every reset takes this lock first,
 * before it reads or wipes anything, so two resets of one owner queue here instead of each holding
 * what the other needs: the wipe's row locks against the profile update at its end (40P01, a
 * deadlock), as when one caller locked the profile first and the other last. It also makes the
 * limit's count exact: the second reset counts after the first has committed its row.
 */
async function lockProfile(ctx: Ctx): Promise<void> {
  await ctx.tx`select 1 from nett.profiles where owner_id = ${ctx.userId} for update`;
}

/** "Try again in 20 minutes": whole minutes, rounded up, at least one. */
function waitWords(seconds: number): string {
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

/**
 * At most RESETS_PER_HOUR in the last hour, counted in the activity log (each reset writes
 * `workspace.reset` there, and a reset keeps the log), in database time as the rows are stamped.
 * Refused as `rate_limited` with `detail.retryAfter`: the seconds until a reset can succeed. That is
 * when the hour holds fewer than the limit, so when the (resets - limit + 1)-th oldest leaves it, not
 * the oldest: with resets 50, 40, 30 and 10 minutes ago and a limit of 3, the one 40 minutes ago, in
 * 20 minutes. Call with the profile locked (lockProfile).
 */
async function assertResetAllowed(ctx: Ctx): Promise<void> {
  const [count] = await ctx.tx<{ resets: number }[]>`
    select count(*)::int as resets from nett.audit_log
    where owner_id = ${ctx.userId} and action = 'workspace.reset' and at > now() - interval '1 hour'`;
  const resets = count?.resets ?? 0;
  if (resets < RESETS_PER_HOUR) return;
  const [next] = await ctx.tx<{ retry: number | null }[]>`
    select ceil(extract(epoch from (at + interval '1 hour' - now())))::int as retry
    from nett.audit_log
    where owner_id = ${ctx.userId} and action = 'workspace.reset' and at > now() - interval '1 hour'
    order by at offset ${resets - RESETS_PER_HOUR} limit 1`;
  const retryAfter = Math.min(HOUR_SECONDS, Math.max(1, next?.retry ?? HOUR_SECONDS));
  throw new NettError(
    'rate_limited',
    `You started over ${resets} times in the last hour. Try again in ${waitWords(retryAfter)}.`,
    { retryAfter, resets },
  );
}

async function assertNotDemo(ctx: Ctx): Promise<void> {
  const [row] = await ctx.tx<
    { is_demo: boolean }[]
  >`select is_demo from nett.profiles where owner_id = ${ctx.userId}`;
  if (row?.is_demo === true) {
    throw new NettError('permission_denied', 'Start over is not available in the demo workspace');
  }
}

/**
 * Wipes the owner's ledger and counts from `trackFrom` on. Audited as `workspace.reset` (counts
 * only). In this order, each refusal before anything is wiped: the profile lock, the limit
 * (`rate_limited`), the first day (`invalid_input`), the demo (`permission_denied`).
 */
export async function resetWorkspace(ctx: Ctx, input: ResetWorkspaceInput): Promise<ResetWorkspaceResult> {
  await lockProfile(ctx);
  await assertResetAllowed(ctx);
  const profile = await loadProfile(ctx);
  const trackFrom = requireTrackFrom(input.trackFrom, dateInZone(ctx.now, profile.timeZone));
  await assertNotDemo(ctx);
  const [row] = await ctx.tx<{ deleted: Record<string, unknown> }[]>`
    select nett.reset_my_workspace(${trackFrom}::date) as deleted`;
  const deleted = Object.fromEntries(Object.entries(row?.deleted ?? {}).map(([t, n]) => [t, Number(n)]));
  const deletedTotal = Object.values(deleted).reduce((sum, n) => sum + n, 0);
  await writeAuditRow(ctx.tx, ctx.actor, {
    action: 'workspace.reset',
    outcome: 'ok',
    detail: { trackFrom, deletedTotal, deleted },
  });
  return { trackFrom, deleted, deletedTotal };
}
