/** Timeline read models: list items with the money side, the signed amount and a counterpart label. */
import type { AccountKind, ClearState, Money, TxnKind, TxnSource, TxnState } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import type { LineView, TransactionListItem } from '../contracts.ts';
import type { PlaceRow, Places } from './places.ts';
import { toDate, toDateOrNull, toInstantOrNull, toMinor, toMinorOrNull } from './rows.ts';

export interface TxnDbRow {
  id: string;
  kind: TxnKind;
  state: TxnState;
  source: TxnSource;
  purchase_date: Date;
  posted_date: Date | null;
  occurred_at: Date | null;
  description: string;
  merchant: string | null;
  project_id: string | null;
  confidence: number;
  original_amount_minor: unknown;
  original_currency: string | null;
  has_open_question: boolean;
}

export interface LineDbRow {
  id: string;
  transaction_id: string;
  account_id: string;
  amount_minor: unknown;
  currency: string;
  memo: string | null;
  clear_state: ClearState | null;
  cleared_on: Date | null;
}

export const TXN_COLUMNS = `t.id, t.kind, t.state, t.source, t.purchase_date, t.posted_date, t.occurred_at, t.description,
  t.merchant, t.project_id, t.confidence, t.original_amount_minor, t.original_currency,
  exists (select 1 from nett.questions q where q.transaction_id = t.id and q.status = 'open') as has_open_question`;

const MONEY_ORDER: readonly AccountKind[] = ['bank', 'credit_card', 'cash', 'wallet', 'investment'];

export function lineView(l: LineDbRow, places: Places): LineView {
  const place = places.get(l.account_id);
  return {
    id: l.id,
    accountId: place.id,
    accountName: place.name,
    accountKind: place.kind,
    amount: { minor: toMinor(l.amount_minor), currency: l.currency.trim() },
    memo: l.memo,
    clearState: l.clear_state,
    clearedOn: toDateOrNull(l.cleared_on),
  };
}

/** The money-side line: a bank/card first, then cash, wallet, investment; the outgoing one of a transfer. */
export function moneyLine(lines: readonly LineView[], places: Places): LineView | null {
  for (const kind of MONEY_ORDER) {
    const matching = lines.filter((l) => l.accountKind === kind);
    const out = matching.find((l) => l.amount.minor < 0) ?? matching[0];
    if (out) return out;
  }
  return lines.find((l) => places.byId.get(l.accountId)?.systemRole === 'unassigned_payment') ?? null;
}

function personLabel(kind: TxnKind, place: PlaceRow, amount: number): string {
  if (kind === 'settlement') return amount < 0 ? `From ${place.name}` : `To ${place.name}`;
  return amount > 0 ? `${place.name} owes me` : `I owe ${place.name}`;
}

/** 'Groceries', 'Kamal owes me', 'To Sampath', 'Phone & internet, split with 3 people'. */
export function counterpartLabel(
  kind: TxnKind,
  lines: readonly LineView[],
  money: LineView | null,
  places: Places,
): string {
  const net = new Map<string, number>();
  for (const l of lines) {
    if (money && l.accountId === money.accountId) continue;
    net.set(l.accountId, (net.get(l.accountId) ?? 0) + l.amount.minor);
  }
  const others = [...net]
    .filter(([, amount]) => amount !== 0)
    .map(([id, amount]) => ({ place: places.get(id), amount }));
  const [only] = others;
  if (others.length === 1 && only) {
    if (only.place.kind === 'person') return personLabel(kind, only.place, only.amount);
    if (MONEY_ORDER.includes(only.place.kind)) {
      return only.amount > 0 ? `To ${only.place.name}` : `From ${only.place.name}`;
    }
    return only.place.name;
  }
  const categories = others.filter((o) => o.place.kind === 'expense');
  const people = others.filter((o) => o.place.kind === 'person');
  const [category] = categories;
  if (categories.length === 1 && category && people.length + 1 === others.length) {
    return `${category.place.name}, split with ${people.length} ${people.length === 1 ? 'person' : 'people'}`;
  }
  return others.length === 0 ? 'Transfer' : others.map((o) => o.place.name).join(' + ');
}

export function listItem(row: TxnDbRow, lines: readonly LineView[], places: Places): TransactionListItem {
  const money = moneyLine(lines, places);
  const positive = lines.filter((l) => l.amount.minor > 0);
  const amount: Money = money
    ? money.amount
    : {
        minor: positive.reduce((s, l) => s + l.amount.minor, 0),
        currency: positive[0]?.amount.currency ?? 'LKR',
      };
  const moneyPlace = money ? places.get(money.accountId) : null;
  const originalMinor = toMinorOrNull(row.original_amount_minor);
  return {
    id: row.id,
    kind: row.kind,
    state: row.state,
    source: row.source,
    purchaseDate: toDate(row.purchase_date),
    postedDate: toDateOrNull(row.posted_date),
    occurredAt: toInstantOrNull(row.occurred_at),
    description: row.description,
    merchant: row.merchant,
    // The money place shown in lists; Unassigned payment (a receipt's unknown payer) is not one.
    account:
      moneyPlace && moneyPlace.kind !== 'clearing' ? { id: moneyPlace.id, name: moneyPlace.name } : null,
    amount,
    counterpartLabel: counterpartLabel(row.kind, lines, money, places),
    projectId: row.project_id,
    confidence: row.confidence,
    hasOpenQuestion: row.has_open_question,
    original:
      originalMinor === null || row.original_currency === null
        ? null
        : { minor: originalMinor, currency: row.original_currency.trim() },
  };
}

export async function loadLineViews(
  ctx: Ctx,
  places: Places,
  txnIds: readonly string[],
): Promise<Map<string, LineView[]>> {
  const out = new Map<string, LineView[]>();
  if (txnIds.length === 0) return out;
  const rows = await ctx.tx<LineDbRow[]>`
    select id, transaction_id, account_id, amount_minor, currency, memo, clear_state, cleared_on
    from nett.ledger_lines where transaction_id = any(${[...new Set(txnIds)]}::uuid[])
    order by transaction_id, position, id`;
  for (const r of rows) {
    const list = out.get(r.transaction_id) ?? [];
    list.push(lineView(r, places));
    out.set(r.transaction_id, list);
  }
  return out;
}

/** List items for the given ids (missing ids are simply absent). */
export async function loadListItems(
  ctx: Ctx,
  places: Places,
  txnIds: readonly string[],
): Promise<Map<string, TransactionListItem>> {
  const ids = [...new Set(txnIds)];
  if (ids.length === 0) return new Map();
  const rows = await ctx.tx.unsafe<TxnDbRow[]>(
    `select ${TXN_COLUMNS} from nett.transactions t where t.id = any($1::uuid[])`,
    [ids],
  );
  const lines = await loadLineViews(ctx, places, ids);
  return new Map(rows.map((r) => [r.id, listItem(r, lines.get(r.id) ?? [], places)]));
}
