/** Loading everything the import planner needs for one place (RLS-scoped reads only). */
import { addDays } from '@nett/core/ledger/dates.ts';
import { selfCheck, statementFrom } from '@nett/core/reconcile/index.ts';
import { unassignedReach } from '@nett/core/reconcile/matching.ts';
import type { UnassignedReach } from '@nett/core/reconcile/matching.ts';
import type {
  ClearingLine,
  ExistingLine,
  ImportPlanInput,
  PendingLine,
  RecentTxn,
  TrackedStatement,
} from '@nett/core/reconcile/index.ts';
import { textKey } from '@nett/core/rules/index.ts';
import type {
  BankParser,
  ParsedStatement,
  RowClass,
  TxnKind,
  TxnSource,
  TxnState,
} from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { loadPlanContext } from './context.ts';
import { isMoneyLine } from './lines.ts';
import { currencyOf } from './places.ts';
import type { PlaceRow, Places, Profile } from './places.ts';
import { toDate, toInstant, toMinor, toMinorOrNull } from './rows.ts';

interface LineDbRow {
  line_id: string;
  transaction_id: string;
  account_id: string;
  amount_minor: unknown;
  currency: string;
  clear_state: 'pending' | 'cleared' | 'opening' | null;
}

/** Every line of the given transactions, keyed by transaction. */
export async function loadTxnLines(
  ctx: Ctx,
  places: Places,
  txnIds: readonly string[],
): Promise<Map<string, ExistingLine[]>> {
  const out = new Map<string, ExistingLine[]>();
  if (txnIds.length === 0) return out;
  const rows = await ctx.tx<LineDbRow[]>`
    select id as line_id, transaction_id, account_id, amount_minor, currency, clear_state
    from nett.ledger_lines where transaction_id = any(${[...new Set(txnIds)]}::uuid[])
    order by transaction_id, position, id`;
  for (const r of rows) {
    const place = places.get(r.account_id);
    const list = out.get(r.transaction_id) ?? [];
    list.push({
      lineId: r.line_id,
      accountId: r.account_id,
      accountKind: place.kind,
      amount: toMinor(r.amount_minor),
      currency: r.currency.trim(),
      clearState: r.clear_state,
    });
    out.set(r.transaction_id, list);
  }
  return out;
}

interface PendingDbRow extends LineDbRow {
  purchase_date: Date;
  created_at: Date;
  merchant: string | null;
  description: string;
  kind: TxnKind;
  state: TxnState;
  source: TxnSource;
  original_amount_minor: unknown;
  original_currency: string | null;
  unclassified: boolean;
  feed_booked: boolean;
  feed_booked_on: string | null;
}

export interface PendingOpts {
  placeIds: readonly string[];
  sources?: readonly TxnSource[];
  /** Purchase dates, inclusive, for both the places' lines and Unassigned's. */
  from?: string;
  to?: string;
  /**
   * Only the Unassigned lines a statement could match (an import): its currency, an amount near a
   * row's, a date in a row's window. Without it, every Unassigned line (inside from/to) is taken.
   */
  unassignedReach?: UnassignedReach | null;
}

/** The candidate lines' conditions, shared by the lock and the read so the two never drift. */
function candidateWhere(ctx: Ctx, unassigned: string, opts: PendingOpts) {
  const sources = opts.sources ?? null;
  const reach = opts.unassignedReach ?? null;
  const reachFilter =
    reach === null
      ? ctx.tx``
      : ctx.tx`and l.currency = ${reach.currency}
          and t.purchase_date between ${reach.from}::date and ${reach.to}::date
          and exists (select 1 from unnest(${reach.amounts}::bigint[]) as a(minor)
                      where sign(a.minor) = sign(l.amount_minor)
                        and abs(a.minor - l.amount_minor) * 100 <= ${reach.tolerancePercent} * abs(l.amount_minor))`;
  return ctx.tx`t.state <> 'void'
      and ((l.account_id = any(${[...opts.placeIds]}::uuid[]) and l.clear_state = 'pending')
           or (l.account_id = ${unassigned} ${reachFilter}))
      and (${sources === null} or t.source = any(${sources ?? []}::nett.txn_source[]))
      and (${opts.from ?? null}::date is null or t.purchase_date >= ${opts.from ?? null}::date)
      and (${opts.to ?? null}::date is null or t.purchase_date <= ${opts.to ?? null}::date)`;
}

/**
 * Pending lines of live estimates on `placeIds`, plus the candidate lines on Unassigned payment.
 *
 * Their transactions are locked until the caller commits (`for no key update`, in id order, so two
 * loaders never deadlock): an SMS join and a statement import write to what they read here, and an
 * Undo (D-070) voiding one meanwhile would otherwise leave the bank's record on a void entry. Under
 * read committed a row Undo voided is waited for, then dropped by the `state <> 'void'` re-check.
 * `no key update`, not `update`: it still excludes Undo's `for update` and every edit's UPDATE, but
 * not the key-share locks other inserts' foreign keys take.
 *
 * The lines are read in a second statement, after the lock: one taken in the same statement would
 * carry its lines and `unclassified` from before the wait, missing what the writer it waited for
 * changed (a line moved or cleared, a category filed).
 */
export async function loadPendingLines(ctx: Ctx, places: Places, opts: PendingOpts): Promise<PendingLine[]> {
  const unassigned = places.role('unassigned_payment').id;
  const locked = await ctx.tx<{ id: string }[]>`
    select t.id from nett.transactions t
    where exists (select 1 from nett.ledger_lines l
                  where l.transaction_id = t.id and ${candidateWhere(ctx, unassigned, opts)})
    order by t.id
    for no key update of t`;
  if (locked.length === 0) return [];
  const rows = await ctx.tx<PendingDbRow[]>`
    select l.id as line_id, l.transaction_id, l.account_id, l.amount_minor, l.currency, l.clear_state,
           t.purchase_date, t.created_at, t.merchant, t.description, t.kind, t.state, t.source,
           t.original_amount_minor, t.original_currency,
           exists (select 1 from nett.ledger_lines o join nett.accounts oa on oa.id = o.account_id
                   where o.transaction_id = t.id and oa.system_role in ('uncategorised', 'unidentified')) as unclassified,
           exists (select 1 from nett.bank_feed_events e join nett.bank_feed_sources s
                   on s.id = e.source_id and s.owner_id = e.owner_id
                   where e.transaction_id = t.id and s.account_id = l.account_id) as feed_booked,
           (select e.booked_on from nett.bank_feed_events e join nett.bank_feed_sources s
            on s.id = e.source_id and s.owner_id = e.owner_id
            where e.transaction_id = t.id and s.account_id = l.account_id) as feed_booked_on
    from nett.ledger_lines l join nett.transactions t on t.id = l.transaction_id
    where t.id = any(${locked.map((r) => r.id)}::uuid[]) and ${candidateWhere(ctx, unassigned, opts)}
    order by t.id, l.id`;
  const lines = await loadTxnLines(
    ctx,
    places,
    rows.map((r) => r.transaction_id),
  );
  return rows.map((r) => {
    const originalMinor = toMinorOrNull(r.original_amount_minor);
    return {
      lineId: r.line_id,
      transactionId: r.transaction_id,
      accountId: r.account_id,
      onUnassigned: r.account_id === unassigned,
      amount: toMinor(r.amount_minor),
      currency: r.currency.trim(),
      purchaseDate: toDate(r.purchase_date),
      createdAt: toInstant(r.created_at),
      merchant: r.merchant,
      description: r.description,
      kind: r.kind,
      state: r.state,
      source: r.source,
      feedBooked: r.feed_booked,
      feedBookedOn: r.feed_booked_on,
      original:
        originalMinor === null || r.original_currency === null
          ? null
          : { minor: originalMinor, currency: r.original_currency.trim() },
      lines: lines.get(r.transaction_id) ?? [],
      unclassified: r.unclassified,
    };
  });
}

/** Clearing lines (In transit / Unidentified) of two-line transactions whose other side is another own money place. */
export async function loadClearing(ctx: Ctx, placeId: string): Promise<ClearingLine[]> {
  const rows = await ctx.tx<
    {
      line_id: string;
      transaction_id: string;
      amount_minor: unknown;
      currency: string;
      purchase_date: Date;
      other: string;
      open_q: string[];
    }[]
  >`
    select c.id as line_id, c.transaction_id, c.amount_minor, c.currency, t.purchase_date, o.account_id as other,
           coalesce((select array_agg(q.id) from nett.questions q where q.transaction_id = t.id and q.status = 'open'), '{}') as open_q
    from nett.ledger_lines c
    join nett.accounts ca on ca.id = c.account_id and ca.system_role in ('in_transit', 'unidentified')
    join nett.transactions t on t.id = c.transaction_id and t.state <> 'void'
    join nett.ledger_lines o on o.transaction_id = t.id and o.id <> c.id
    join nett.accounts oa on oa.id = o.account_id and oa.kind in ('bank', 'credit_card', 'cash', 'wallet')
    where o.account_id <> ${placeId}
      and (select count(*) from nett.ledger_lines x where x.transaction_id = t.id) = 2`;
  return rows.map((r) => ({
    lineId: r.line_id,
    transactionId: r.transaction_id,
    amount: toMinor(r.amount_minor),
    currency: r.currency.trim(),
    date: toDate(r.purchase_date),
    otherPlaceId: r.other,
    openQuestionIds: r.open_q,
  }));
}

/** Transactions on the place in [from, to] (refund originals, fee_of targets). */
async function loadRecent(
  ctx: Ctx,
  places: Places,
  placeId: string,
  range: { from: string; to: string },
): Promise<RecentTxn[]> {
  const rows = await ctx.tx<
    {
      transaction_id: string;
      purchase_date: Date;
      amount_minor: unknown;
      merchant: string | null;
      description: string;
      kind: TxnKind;
      refunded: unknown;
    }[]
  >`
    select t.id as transaction_id, t.purchase_date, l.amount_minor, t.merchant, t.description, t.kind,
           coalesce((select sum(rl.amount_minor) from nett.transaction_links k
                     join nett.ledger_lines rl on rl.transaction_id = k.from_transaction_id
                     join nett.accounts ra on ra.id = rl.account_id and ra.kind in ('bank', 'credit_card')
                     where k.to_transaction_id = t.id and k.kind = 'refund_of'), 0)::bigint as refunded
    from nett.ledger_lines l join nett.transactions t on t.id = l.transaction_id
    where l.account_id = ${placeId} and t.state <> 'void'
      and t.purchase_date between ${range.from}::date and ${range.to}::date`;
  const lines = await loadTxnLines(
    ctx,
    places,
    rows.map((r) => r.transaction_id),
  );
  return rows.map((r) => ({
    transactionId: r.transaction_id,
    date: toDate(r.purchase_date),
    amount: toMinor(r.amount_minor),
    merchant: r.merchant,
    description: r.description,
    kind: r.kind,
    counter: (lines.get(r.transaction_id) ?? [])
      .filter(
        (l) =>
          !isMoneyLine({ kind: l.accountKind, systemRole: places.byId.get(l.accountId)?.systemRole ?? null }),
      )
      .map((l) => ({ accountId: l.accountId, amount: l.amount })),
    refundedMinor: toMinor(r.refunded),
  }));
}

/** Wallet places for every wallet the rows name; missing ones get an id now and are created on write. */
async function resolveWallets(
  ctx: Ctx,
  place: PlaceRow,
  classes: readonly RowClass[],
): Promise<{ wallets: Map<string, string>; create: { id: string; name: string; currency: string }[] }> {
  const names = [...new Set(classes.flatMap((c) => (c.kind === 'wallet' ? [c.wallet] : [])))];
  const wallets = new Map<string, string>();
  const create: { id: string; name: string; currency: string }[] = [];
  if (names.length === 0) return { wallets, create };
  const currency = currencyOf(place);
  const existing = await ctx.tx<{ id: string; name: string }[]>`
    select id, name from nett.accounts where kind = 'wallet' and currency = ${currency} and archived_at is null`;
  for (const name of names) {
    const key = textKey(name);
    const found = existing.find((w) => textKey(w.name) === key);
    if (found) {
      wallets.set(key, found.id);
    } else {
      const id = crypto.randomUUID();
      wallets.set(key, id);
      create.push({ id, name: name.trim().slice(0, 80), currency });
    }
  }
  return { wallets, create };
}

export interface LoadedImport {
  input: ImportPlanInput;
  newWallets: { id: string; name: string; currency: string }[];
}

/**
 * The part of the statement Nett records: from the first day it counts (profiles.track_from). Only
 * a file that adds up with itself is cut, so a broken row before the start is still held as
 * self_check_failed on the whole file.
 */
export function trackedPart(statement: ParsedStatement, trackFrom: string | null): TrackedStatement {
  return selfCheck(statement).ok ? statementFrom(statement, trackFrom) : { kind: 'all', statement };
}

export async function loadImportInput(
  ctx: Ctx,
  args: {
    places: Places;
    profile: Profile;
    place: PlaceRow;
    parser: BankParser;
    statement: ParsedStatement;
    fingerprints: string[];
  },
): Promise<LoadedImport> {
  const { places, place, statement, parser } = args;
  const currency = currencyOf(place);
  const rowClasses = statement.rows.map((r) => parser.classifyRow(r));
  const [existing, ledger, checkpoint, pending, starting, clearing, recent, answered, wallets] =
    await Promise.all([
      ctx.tx<{ fingerprint: string }[]>`
      select fingerprint from nett.statement_rows where account_id = ${place.id} and fingerprint = any(${args.fingerprints})`,
      ctx.tx<{ cleared: unknown; reconciled: boolean }[]>`
      select coalesce((select sum(cleared_minor) from nett.account_balances where account_id = ${place.id} and currency = ${currency}), 0)::bigint as cleared,
             exists (select 1 from nett.ledger_lines l join nett.transactions t on t.id = l.transaction_id
                     where l.account_id = ${place.id} and l.clear_state in ('cleared', 'opening') and t.state <> 'void') as reconciled`,
      ctx.tx<{ as_of: Date; balance_minor: unknown }[]>`
      select as_of, balance_minor from nett.latest_checkpoints where account_id = ${place.id}`,
      loadPendingLines(ctx, places, {
        placeIds: [place.id],
        // Unassigned entries only as far as this statement's rows could match them: a card's SMS
        // must never wait for an import of another account.
        unassignedReach: unassignedReach(statement.rows, currency),
      }),
      ctx.tx<{ id: string }[]>`
      select distinct t.id from nett.transactions t join nett.ledger_lines l on l.transaction_id = t.id
      where t.kind = 'opening_balance' and t.state = 'estimated' and l.account_id = ${place.id} and l.clear_state = 'pending'`,
      loadClearing(ctx, place.id),
      loadRecent(ctx, places, place.id, {
        from: addDays(statement.periodStart, -60),
        to: statement.periodEnd,
      }),
      ctx.tx<{ transaction_id: string }[]>`
      select distinct transaction_id from nett.questions
      where kind = 'never_posted' and status in ('answered', 'dismissed') and transaction_id is not null`,
      resolveWallets(ctx, place, rowClasses),
    ]);
  const merchants = [
    ...rowClasses.flatMap((c) =>
      c.kind === 'card_purchase' || c.kind === 'wallet' || c.kind === 'reversal' ? [c.merchant] : [],
    ),
    ...pending.flatMap((p) => (p.merchant === null ? [] : [p.merchant])),
  ];
  const context = await loadPlanContext(ctx, {
    places,
    profile: args.profile,
    bankCode: parser.bankCode,
    merchants,
  });
  const [ledgerRow] = ledger;
  const [cp] = checkpoint;
  return {
    newWallets: wallets.create,
    input: {
      place: { id: place.id, name: place.name, kind: place.kind, currency, bankCode: place.bankCode },
      statement,
      rowClasses,
      fingerprints: args.fingerprints,
      existingFingerprints: new Set(existing.map((e) => e.fingerprint)),
      ledger: {
        hasReconciled: ledgerRow?.reconciled ?? false,
        clearedTotal: toMinor(ledgerRow?.cleared ?? 0),
        latestCheckpoint: cp ? { asOf: toDate(cp.as_of), balance: toMinor(cp.balance_minor) } : null,
      },
      pending,
      startingBalanceTxnIds: starting.map((s) => s.id),
      clearing,
      recent,
      wallets: wallets.wallets,
      neverPostedAnswered: new Set(answered.map((a) => a.transaction_id)),
      context,
    },
  };
}
