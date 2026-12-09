/**
 * Resetting one owner's workspace on a live database (scripts/reset-workspace.ts): the same
 * workspace.resetWorkspace the app's Start over runs, plus what only an operator does. Everything
 * it reports is a count; SMS text, names and numbers never leave memory.
 *
 * With --keep-sms-since, the owner's SMS that arrived since then are read into memory and replayed
 * after the wipe through the real ingest use-case, as their phone. Ingest stores an SMS only for a
 * bank the owner has (D-030), so the replay needs the owner's money accounts back:
 * --restore-accounts re-creates them from a snapshot also held in memory (kind, name, bank,
 * currency, mask and card or account aliases; no balance, no ledger), and binds the SMS senders the
 * owner added to them again (D-132), so a bound sender's kept texts come back too.
 *
 * All or nothing: the read, the wipe, the restore and the replay are one transaction, so a failure
 * anywhere (a refused account, a crash, a lost connection) leaves the workspace as it was, SMS
 * included. The owner's phones are locked first, so an SMS the shortcut sends meanwhile waits for
 * the commit and then lands in the new workspace instead of being wiped unread. A dry run is the
 * same transaction rolled back: it reports exactly what --apply would do. --apply also rolls back,
 * and says so, when the wipe left more than a new user has or a kept SMS would not come back.
 * Stored files go only after the commit.
 */
import { addAlias, createAccount } from '../../../packages/server/src/accounts.ts';
import { parserBySender } from '../../../packages/server/src/engine/parsers.ts';
import { bindSmsSender } from '../../../packages/server/src/formats/senders.ts';
import type {
  CreateAccountInput,
  IngestSmsInput,
  IngestSmsResult,
} from '../../../packages/server/src/contracts.ts';
import { withUser, writeAuditRow } from '../../../packages/server/src/db.ts';
import type { Actor, Ctx, Sql } from '../../../packages/server/src/db.ts';
import { ingestSms } from '../../../packages/server/src/ingest.ts';
import { countOwnerObjects, removeOwnerObjects } from '../../../packages/server/src/platform/demo-storage.ts';
import type { StorageConfig } from '../../../packages/server/src/platform/demo-storage.ts';
import { resultAudit } from '../../../packages/server/src/platform/ingest-http.ts';
import { resetWorkspace, workspaceCounts } from '../../../packages/server/src/workspace.ts';

export interface ResetOptions {
  owner: string;
  apply: boolean;
  /** The first day Nett counts after the reset (required to apply, and to rehearse). */
  trackFrom?: string;
  /** Replay the owner's SMS that arrived at or after this instant. */
  keepSmsSince?: string;
  /** Re-create the owner's money accounts before replaying (required with keepSmsSince). */
  restoreAccounts: boolean;
}

/** Test seams. Production passes none. */
export interface ResetHooks {
  /** Runs inside the reset's transaction, right after the wipe and before the restore. */
  afterWipe?: (ctx: Ctx) => Promise<void>;
}

/** Counts only: what a reset would do (dry run), did (applied), or would have done (refused). */
export interface ResetReport {
  /** dry-run: rehearsed and rolled back. refused: --apply rolled back; see notEmpty and notReplayed. */
  mode: 'dry-run' | 'applied' | 'refused';
  trackFrom: string | null;
  before: { wiped: Record<string, number>; kept: Record<string, number> };
  smsToReplay: number;
  moneyAccounts: number;
  moneyAccountAliases: number;
  storageObjects: number | null;
  /** SMS senders the owner bound to a money account (D-132), bound again on the restored ones. */
  smsSenders: number;
  /** From here on, only with a trackFrom: what the transaction did before its commit or rollback. */
  deletedRows?: number;
  /** Wiped tables that still hold more than a new user's rows after the wipe (should be none). */
  notEmpty?: string[];
  restoredAccounts?: number;
  restoredAliases?: number;
  /** Senders bound again, each to its account's restored copy. */
  restoredBindings?: number;
  /**
   * Senders not bound again, by why: a plug-in bank now reads the sender (Nett stores its texts by
   * that plug-in), or its account was archived (not restored; its kept texts then do not come back).
   */
  skippedBindings?: SkippedBindings;
  /** Replayed SMS per `status:outcome`. */
  replay?: Record<string, number>;
  /** Kept SMS the replay did not store again, other than those before the start (should be 0). */
  notReplayed?: number;
  after?: { moneyAccounts: number; moneyAccountsWithAliases: number };
  /** Applied only: stored files Storage says it removed after the commit (null without storage settings). */
  storageDeleted?: number | null;
  /** Applied only: files counted before the run that Storage did not remove (should be 0). */
  storageNotRemoved?: number;
  /** Applied only: the ledger reset committed, but removing the stored files failed. */
  storageFailed?: true;
}

interface KeptSms {
  text: string;
  sender: string;
  receivedAt: string;
  via: IngestSmsInput['via'];
  deviceId: string | null;
  /** The phone's id for the message (D-133): replayed with it, so identical alerts stay apart. */
  deliveryId: string | null;
}

interface MoneyAccount {
  /** The account's id before the wipe, so its senders are bound to its restored copy. */
  id: string;
  account: Omit<CreateAccountInput, 'aliases'>;
  aliases: NonNullable<CreateAccountInput['aliases']>;
}

/** Counts only: why a binding was not restored. */
interface SkippedBindings {
  pluginSender: number;
  accountNotRestored: number;
}

/** A sender the owner bound (D-132), by the id of its account before the wipe. */
interface Binding {
  sender: string;
  accountId: string;
}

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

/**
 * Locks the owner's phones until the commit. The token lookup updates the device row, so an SMS
 * the shortcut sends now waits; one already being stored holds a key-share lock on its device, so
 * this waits for it, and the read below sees it.
 */
async function lockPhones(ctx: Ctx): Promise<void> {
  await ctx.tx`select id from nett.devices order by id for update`;
}

async function readSms(ctx: Ctx, since: string): Promise<KeptSms[]> {
  const rows = await ctx.tx<
    {
      body: string;
      sender: string;
      received_at: Date;
      via: string;
      device_id: string | null;
      delivery_id: string | null;
    }[]
  >`
    select body, sender, received_at, via, device_id, delivery_id from nett.originals
    where kind = 'sms' and received_at >= ${since} order by received_at, id`;
  return rows.map((r) => ({
    text: r.body,
    sender: r.sender,
    receivedAt: r.received_at.toISOString(),
    via: VIAS.find((v) => v === r.via) ?? 'shortcut',
    deviceId: r.device_id,
    deliveryId: r.delivery_id,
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
    where kind in ('card_last4', 'account_number', 'account_suffix') order by created_at, id`;
  return rows.map((r) => {
    const account: MoneyAccount['account'] = {
      kind: r.kind,
      name: r.name,
      currency: r.currency.trim(),
      isSpendable: r.is_spendable,
    };
    if (r.bank_code !== null) account.bankCode = r.bank_code;
    if (r.number_masked !== null) account.numberMasked = r.number_masked;
    if (r.icon !== null) account.icon = r.icon;
    const own = aliases.filter((a) => a.account_id === r.id).map((a) => ({ kind: a.kind, value: a.value }));
    return { id: r.id, account, aliases: own };
  });
}

async function readBindings(ctx: Ctx): Promise<Binding[]> {
  const rows = await ctx.tx<{ sender: string; account_id: string }[]>`
    select sender, account_id from nett.sms_senders order by sender`;
  return rows.map((r) => ({ sender: r.sender, accountId: r.account_id }));
}

/**
 * Re-creates the accounts through the real use-cases. Aliases go one at a time (addAlias), as
 * Settings adds them: createAccount takes at most ten, and an owner may have more. Returns each old
 * account id's restored copy.
 */
async function restore(
  ctx: Ctx,
  accounts: readonly MoneyAccount[],
): Promise<{ aliases: number; restored: Map<string, string> }> {
  let aliases = 0;
  const restored = new Map<string, string>();
  for (const { id, account, aliases: own } of accounts) {
    // oxlint-disable-next-line no-await-in-loop -- one account at a time, in their old order
    const created = await createAccount(ctx, account);
    restored.set(id, created.id);
    for (const alias of own) {
      // oxlint-disable-next-line no-await-in-loop -- addAlias checks each against the ones before it
      await addAlias(ctx, created.id, alias);
      aliases += 1;
    }
  }
  return { aliases, restored };
}

/**
 * Binds each sender again to its account's restored copy, through the real use-case (D-132). Two are
 * skipped and counted, never fatal: a sender a plug-in bank now reads (binding it is refused; its
 * texts are stored by that plug-in), and one whose account was archived (not restored: its kept
 * texts then do not come back, and --apply refuses, the report saying why).
 */
async function restoreBindings(
  ctx: Ctx,
  bindings: readonly Binding[],
  restored: ReadonlyMap<string, string>,
): Promise<{ bound: number; skipped: SkippedBindings }> {
  let bound = 0;
  const skipped: SkippedBindings = { pluginSender: 0, accountNotRestored: 0 };
  for (const { sender, accountId } of bindings) {
    const copy = restored.get(accountId);
    if (parserBySender(sender) !== null) {
      skipped.pluginSender += 1;
    } else if (copy === undefined) {
      skipped.accountNotRestored += 1;
    } else {
      // oxlint-disable-next-line no-await-in-loop -- one at a time, as Settings binds them
      await bindSmsSender(ctx, { sender, accountId: copy });
      bound += 1;
    }
  }
  return { bound, skipped };
}

async function setupState(ctx: Ctx): Promise<NonNullable<ResetReport['after']>> {
  const [row] = await ctx.tx<{ accounts: number; with_aliases: number }[]>`
    select count(*)::int as accounts,
           count(*) filter (where exists (select 1 from nett.account_aliases x where x.account_id = a.id))::int as with_aliases
    from nett.accounts a where kind = any(${[...MONEY_KINDS]}::nett.account_kind[]) and archived_at is null`;
  return { moneyAccounts: row?.accounts ?? 0, moneyAccountsWithAliases: row?.with_aliases ?? 0 };
}

/** The replay's audit entry, as the live ingest writes it: the phone, the outcome, never the text. */
async function auditReplayed(ctx: Ctx, m: KeptSms, result: IngestSmsResult): Promise<void> {
  const actor: Actor =
    m.deviceId === null
      ? { type: 'system', userId: ctx.userId, id: 'script.reset-workspace', label: 'Reset script' }
      : { type: 'device', userId: ctx.userId, id: m.deviceId, label: 'Replayed after reset' };
  const originalId = result.detail?.originalId ?? undefined;
  await writeAuditRow(ctx.tx, actor, {
    action: 'ingest.sms',
    outcome: 'ok',
    targetType: originalId === undefined ? undefined : 'original',
    targetId: originalId,
    detail: { via: 'reset-replay', ...resultAudit(result) },
  });
}

/** Replays the kept SMS in arrival order through the real ingest use-case; counts by result. */
async function replay(ctx: Ctx, messages: readonly KeptSms[]): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const m of messages) {
    // oxlint-disable-next-line no-await-in-loop -- in arrival order, as the phone sent them
    const result = await ingestSms(ctx, {
      text: m.text,
      sender: m.sender,
      receivedAt: m.receivedAt,
      via: m.via,
      ...(m.deviceId === null ? {} : { deviceId: m.deviceId }),
      ...(m.deliveryId === null ? {} : { deliveryId: m.deliveryId }),
    });
    // oxlint-disable-next-line no-await-in-loop -- its audit entry, in the same transaction
    await auditReplayed(ctx, m, result);
    const key = `${result.status}:${result.detail?.outcome ?? '-'}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/** Kept SMS that did not come back: anything but stored again, or dropped as before the start. */
function notReplayed(replayed: Record<string, number>): number {
  return Object.entries(replayed)
    .filter(([key]) => !key.startsWith('accepted:') && key !== 'dropped:before_start')
    .reduce((sum, [, n]) => sum + n, 0);
}

/** Wiped tables that hold more than a new user's rows. */
function leftOver(wiped: Record<string, number>): string[] {
  return Object.entries(wiped)
    .filter(([table, rows]) => rows !== (NEW_USER[table] ?? 0))
    .map(([table]) => table);
}

/** Thrown inside the transaction to roll it back while keeping the report. */
class RolledBackError extends Error {
  readonly report: ResetReport;
  constructor(report: ResetReport) {
    super(`reset rolled back (${report.mode})`);
    this.name = 'RolledBackError';
    this.report = report;
  }
}

/** Without a start date: counts only, as before anything is rehearsed. */
type Counted = Omit<ResetReport, 'mode' | 'storageObjects'>;

async function rehearseOrApply(
  ctx: Ctx,
  options: ResetOptions,
  hooks: ResetHooks,
): Promise<{ counted: Counted; done: boolean }> {
  await lockPhones(ctx);
  const counts = await workspaceCounts(ctx);
  const sms = options.keepSmsSince === undefined ? [] : await readSms(ctx, options.keepSmsSince);
  const accounts = options.restoreAccounts ? await readMoneyAccounts(ctx) : [];
  const bindings = options.restoreAccounts ? await readBindings(ctx) : [];
  const counted: Counted = {
    trackFrom: options.trackFrom ?? null,
    before: { wiped: byTable(counts.wiped), kept: byTable(counts.kept) },
    smsToReplay: sms.length,
    moneyAccounts: accounts.length,
    moneyAccountAliases: accounts.reduce((sum, a) => sum + a.aliases.length, 0),
    smsSenders: bindings.length,
  };
  if (options.trackFrom === undefined) return { counted, done: false };
  const reset = await resetWorkspace(ctx, { trackFrom: options.trackFrom });
  // The wipe ran its ledger checks at once (nett.reset_my_workspace); writes from here on are
  // checked at the commit again, as in every other use-case.
  await ctx.tx`set constraints all deferred`;
  const wiped = await workspaceCounts(ctx);
  await hooks.afterWipe?.(ctx);
  const { aliases: restoredAliases, restored } = await restore(ctx, accounts);
  // The senders before the replay: ingest stores a bound sender's text only while it is bound.
  const { bound: restoredBindings, skipped: skippedBindings } = await restoreBindings(
    ctx,
    bindings,
    restored,
  );
  const replayed = await replay(ctx, sms);
  return {
    counted: {
      ...counted,
      deletedRows: reset.deletedTotal,
      notEmpty: leftOver(byTable(wiped.wiped)),
      restoredAccounts: accounts.length,
      restoredAliases,
      restoredBindings,
      skippedBindings,
      replay: replayed,
      notReplayed: notReplayed(replayed),
      after: await setupState(ctx),
    },
    done: true,
  };
}

function mustCommit(counted: Counted): boolean {
  return (counted.notEmpty?.length ?? 0) === 0 && (counted.notReplayed ?? 0) === 0;
}

export async function runWorkspaceReset(
  sql: Sql,
  options: ResetOptions,
  storage: StorageConfig | null,
  hooks: ResetHooks = {},
): Promise<ResetReport> {
  if (options.apply && options.trackFrom === undefined) throw new Error('--apply needs --track-from');
  if (options.keepSmsSince !== undefined && !options.restoreAccounts) {
    throw new Error('replaying SMS needs their accounts: add --restore-accounts');
  }
  const storageObjects = storage === null ? null : await countOwnerObjects(storage, options.owner);
  const report = await withUser(sql, operator(options.owner), async (ctx): Promise<ResetReport> => {
    const { counted, done } = await rehearseOrApply(ctx, options, hooks);
    if (!done || !options.apply) throw new RolledBackError({ mode: 'dry-run', storageObjects, ...counted });
    if (!mustCommit(counted)) throw new RolledBackError({ mode: 'refused', storageObjects, ...counted });
    return { mode: 'applied', storageObjects, ...counted };
  }).catch((error: unknown) => {
    if (error instanceof RolledBackError) return error.report;
    throw error;
  });
  if (report.mode !== 'applied') return report;
  // Files go after the commit: a failed wipe leaves them in place, and deleting twice is harmless.
  // The ledger is already reset here, so a storage failure is reported, not thrown.
  if (storage === null) return { ...report, storageDeleted: null };
  try {
    const removed = await removeOwnerObjects(storage, options.owner);
    // A file uploaded meanwhile can make `removed` the larger; only a shortfall needs the operator.
    const notRemoved = Math.max(0, (report.storageObjects ?? 0) - removed);
    return { ...report, storageDeleted: removed, storageNotRemoved: notRemoved };
  } catch {
    return { ...report, storageDeleted: null, storageFailed: true };
  }
}

/**
 * Whether the run needs the operator: refused, or a rehearsal --apply would refuse, files left, or
 * SMS senders it could not bind again.
 */
export function needsAttention(report: ResetReport): boolean {
  const skipped = report.skippedBindings;
  return (
    report.mode === 'refused' ||
    (skipped !== undefined && skipped.pluginSender + skipped.accountNotRestored > 0) ||
    (report.notEmpty?.length ?? 0) > 0 ||
    (report.notReplayed ?? 0) > 0 ||
    report.storageFailed === true ||
    (report.storageNotRemoved ?? 0) > 0
  );
}
