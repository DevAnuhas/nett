/**
 * Resetting one owner's workspace on a live database (scripts/reset-workspace.ts): the same
 * workspace.resetWorkspace the app's Start over runs, plus what only an operator does. Everything
 * it reports is a count; SMS text, names and numbers never leave memory.
 *
 * With --keep-sms-since, the owner's SMS that arrived since then are read into memory before the
 * wipe and replayed afterwards through the real ingest use-case, as their phone. Ingest stores an
 * SMS only for a bank the owner has (D-030), so the replay needs the owner's money accounts back:
 * --restore-accounts re-creates them from a snapshot also held in memory (kind, name, bank,
 * currency, mask and card or account aliases; no balance, no ledger).
 */
import { createAccount } from '../../../packages/server/src/accounts.ts';
import type { CreateAccountInput, IngestSmsInput } from '../../../packages/server/src/contracts.ts';
import { audited, withUser } from '../../../packages/server/src/db.ts';
import type { Actor, Ctx, Sql } from '../../../packages/server/src/db.ts';
import { ingestSms } from '../../../packages/server/src/ingest.ts';
import { countOwnerObjects, removeOwnerObjects } from '../../../packages/server/src/platform/demo-storage.ts';
import type { StorageConfig } from '../../../packages/server/src/platform/demo-storage.ts';
import { resultAudit } from '../../../packages/server/src/platform/ingest-http.ts';
import { resetWorkspace, workspaceCounts } from '../../../packages/server/src/workspace.ts';

export interface ResetOptions {
  owner: string;
  apply: boolean;
  /** The first day nett counts after the reset (required to apply). */
  trackFrom?: string;
  /** Replay the owner's SMS that arrived at or after this instant. */
  keepSmsSince?: string;
  /** Re-create the owner's money accounts before replaying (required with keepSmsSince). */
  restoreAccounts: boolean;
}

/** Counts only: what a reset would do, and what it did. */
export interface ResetReport {
  mode: 'dry-run' | 'applied';
  trackFrom: string | null;
  before: { wiped: Record<string, number>; kept: Record<string, number> };
  smsToReplay: number;
  moneyAccounts: number;
  storageObjects: number | null;
  deletedRows?: number;
  storageDeleted?: number | null;
  /** Wiped tables that still hold more than a new user's rows after the wipe (should be none). */
  notEmpty?: string[];
  restoredAccounts?: number;
  replay?: Record<string, number>;
  after?: { moneyAccounts: number; moneyAccountsWithAliases: number };
}

interface KeptSms {
  text: string;
  sender: string;
  receivedAt: string;
  via: IngestSmsInput['via'];
  deviceId: string | null;
}

type MoneyAccount = CreateAccountInput;

const MONEY_KINDS = ['bank', 'credit_card', 'wallet'] as const;
const VIAS: readonly IngestSmsInput['via'][] = ['shortcut', 'web', 'seed', 'test'];
/** What a new user has in wiped tables: 13 system places and 15 categories, and plan settings. */
const NEW_USER: Readonly<Record<string, number>> = { accounts: 28, plan_settings: 1 };

function operator(owner: string): Actor {
  return { type: 'system', userId: owner, id: 'script.reset-workspace', label: 'Reset script' };
}

function byTable(rows: readonly { table: string; rows: number }[]): Record<string, number> {
  return Object.fromEntries(rows.map((r) => [r.table, r.rows]));
}

async function readSms(ctx: Ctx, since: string): Promise<KeptSms[]> {
  const rows = await ctx.tx<
    { body: string; sender: string; received_at: Date; via: string; device_id: string | null }[]
  >`
    select body, sender, received_at, via, device_id from nett.originals
    where kind = 'sms' and received_at >= ${since} order by received_at, id`;
  return rows.map((r) => ({
    text: r.body,
    sender: r.sender,
    receivedAt: r.received_at.toISOString(),
    via: VIAS.find((v) => v === r.via) ?? 'shortcut',
    deviceId: r.device_id,
  }));
}

async function readMoneyAccounts(ctx: Ctx): Promise<MoneyAccount[]> {
  const rows = await ctx.tx<
    {
      id: string;
      kind: (typeof MONEY_KINDS)[number];
      name: string;
      currency: string;
      bank_code: string | null;
      number_masked: string | null;
      is_spendable: boolean;
      icon: string | null;
    }[]
  >`
    select id, kind, name, currency, bank_code, number_masked, is_spendable, icon from nett.accounts
    where kind = any(${[...MONEY_KINDS]}::nett.account_kind[]) and archived_at is null
    order by sort_order, name, id`;
  const aliases = await ctx.tx<
    { account_id: string; kind: 'card_last4' | 'account_number' | 'account_suffix'; value: string }[]
  >`
    select account_id, kind, value from nett.account_aliases
    where kind in ('card_last4', 'account_number', 'account_suffix')`;
  return rows.map((r) => {
    const account: MoneyAccount = {
      kind: r.kind,
      name: r.name,
      currency: r.currency.trim(),
      isSpendable: r.is_spendable,
      aliases: aliases.filter((a) => a.account_id === r.id).map((a) => ({ kind: a.kind, value: a.value })),
    };
    if (r.bank_code !== null) account.bankCode = r.bank_code;
    if (r.number_masked !== null) account.numberMasked = r.number_masked;
    if (r.icon !== null) account.icon = r.icon;
    return account;
  });
}

async function setupState(ctx: Ctx): Promise<NonNullable<ResetReport['after']>> {
  const [row] = await ctx.tx<{ accounts: number; with_aliases: number }[]>`
    select count(*)::int as accounts,
           count(*) filter (where exists (select 1 from nett.account_aliases x where x.account_id = a.id))::int as with_aliases
    from nett.accounts a where kind = any(${[...MONEY_KINDS]}::nett.account_kind[]) and archived_at is null`;
  return { moneyAccounts: row?.accounts ?? 0, moneyAccountsWithAliases: row?.with_aliases ?? 0 };
}

/** Replays the kept SMS as their phone, through the real ingest use-case; counts by result. */
async function replay(
  sql: Sql,
  owner: string,
  messages: readonly KeptSms[],
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const m of messages) {
    const actor: Actor =
      m.deviceId === null
        ? operator(owner)
        : { type: 'device', userId: owner, id: m.deviceId, label: 'Replayed after reset' };
    // oxlint-disable-next-line no-await-in-loop -- in arrival order, as the phone sent them
    const result = await audited(
      sql,
      actor,
      { action: 'ingest.sms', detail: { via: 'reset-replay' }, resultDetail: resultAudit },
      async (ctx) =>
        ingestSms(ctx, {
          text: m.text,
          sender: m.sender,
          receivedAt: m.receivedAt,
          via: m.via,
          ...(m.deviceId === null ? {} : { deviceId: m.deviceId }),
        }),
    );
    const key = `${result.status}:${result.detail?.outcome ?? '-'}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/** Wiped tables that hold more than a new user's rows. */
function leftOver(wiped: Record<string, number>): string[] {
  return Object.entries(wiped)
    .filter(([table, rows]) => rows !== (NEW_USER[table] ?? 0))
    .map(([table]) => table);
}

export async function runWorkspaceReset(
  sql: Sql,
  options: ResetOptions,
  storage: StorageConfig | null,
): Promise<ResetReport> {
  const actor = operator(options.owner);
  if (options.apply && options.trackFrom === undefined) throw new Error('--apply needs --track-from');
  if (options.keepSmsSince !== undefined && !options.restoreAccounts) {
    throw new Error('replaying SMS needs their accounts: add --restore-accounts');
  }
  const before = await withUser(sql, actor, async (ctx) => ({
    counts: await workspaceCounts(ctx),
    sms: options.keepSmsSince === undefined ? [] : await readSms(ctx, options.keepSmsSince),
    accounts: options.restoreAccounts ? await readMoneyAccounts(ctx) : [],
  }));
  const report: ResetReport = {
    mode: options.apply ? 'applied' : 'dry-run',
    trackFrom: options.trackFrom ?? null,
    before: { wiped: byTable(before.counts.wiped), kept: byTable(before.counts.kept) },
    smsToReplay: before.sms.length,
    moneyAccounts: before.accounts.length,
    storageObjects: storage === null ? null : await countOwnerObjects(storage, options.owner),
  };
  if (!options.apply || options.trackFrom === undefined) return report;
  const { trackFrom } = options;

  const reset = await withUser(sql, actor, async (ctx) => resetWorkspace(ctx, { trackFrom }));
  // Files go after the commit: a failed wipe leaves them in place, and deleting twice is harmless.
  const storageDeleted = storage === null ? null : await removeOwnerObjects(storage, options.owner);
  const wiped = await withUser(sql, actor, async (ctx) => workspaceCounts(ctx));
  for (const account of before.accounts) {
    // oxlint-disable-next-line no-await-in-loop -- one account at a time, in their old order
    await withUser(sql, actor, async (ctx) => createAccount(ctx, account));
  }
  const replayed = await replay(sql, options.owner, before.sms);
  return {
    ...report,
    deletedRows: reset.deletedTotal,
    storageDeleted,
    notEmpty: leftOver(byTable(wiped.wiped)),
    restoredAccounts: before.accounts.length,
    replay: replayed,
    after: await withUser(sql, actor, async (ctx) => setupState(ctx)),
  };
}
