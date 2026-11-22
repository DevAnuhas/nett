/** listTransactions: filters, search, keyset (cursor) pagination, newest first. */
import { isIsoDate } from '@nett/core/ledger/dates.ts';
import { TXN_KINDS, TXN_STATES } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import type { Page, TransactionFilter, TransactionListItem } from '../contracts.ts';
import { NettError } from '../errors.ts';
import type { Places } from './places.ts';
import { isUuid, toDate } from './rows.ts';
import { loadListItems } from './views.ts';

const DEFAULT_LIMIT = 50;
/** created_at as Postgres prints it, e.g. '2026-12-02 12:56:08.831234+00'. */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/u;
const MAX_LIMIT = 200;

interface Cursor {
  d: string;
  c: string;
  i: string;
}

function encodeCursor(c: Cursor): string {
  return btoa(JSON.stringify(c)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function decodeCursor(text: string): Cursor {
  try {
    const padded = text.replaceAll('-', '+').replaceAll('_', '/');
    const value: unknown = JSON.parse(atob(padded + '='.repeat((4 - (padded.length % 4)) % 4)));
    if (typeof value === 'object' && value !== null) {
      const d: unknown = Reflect.get(value, 'd');
      const c: unknown = Reflect.get(value, 'c');
      const i: unknown = Reflect.get(value, 'i');
      if (
        typeof d === 'string' &&
        isIsoDate(d) &&
        typeof c === 'string' &&
        TIMESTAMP.test(c) &&
        typeof i === 'string' &&
        isUuid(i)
      ) {
        return { d, c, i };
      }
    }
  } catch {
    // fall through
  }
  throw new NettError('invalid_input', 'invalid cursor');
}

function validIds(ids: readonly (string | undefined)[]): void {
  for (const id of ids) {
    if (id !== undefined && !isUuid(id)) throw new NettError('invalid_input', 'invalid id in filter');
  }
}

function validate(filter: TransactionFilter): void {
  validIds([filter.accountId, filter.categoryId, filter.personId, filter.projectId]);
  for (const d of [filter.from, filter.to]) {
    if (d !== undefined && !isIsoDate(d)) throw new NettError('invalid_input', 'dates are YYYY-MM-DD');
  }
  if (filter.state?.some((s) => !TXN_STATES.includes(s)) === true) {
    throw new NettError('invalid_input', 'unknown state');
  }
  if (filter.kind?.some((k) => !TXN_KINDS.includes(k)) === true) {
    throw new NettError('invalid_input', 'unknown kind');
  }
  if (
    filter.minAbsMinor !== undefined &&
    (!Number.isSafeInteger(filter.minAbsMinor) || filter.minAbsMinor < 0)
  ) {
    throw new NettError('invalid_input', 'minAbsMinor must be a non-negative integer');
  }
}

/** '%', '_' and '\' are literal in a search. */
function likePattern(search: string): string {
  return `%${search
    .trim()
    .replaceAll('\\', String.raw`\\`)
    .replaceAll('%', String.raw`\%`)
    .replaceAll('_', String.raw`\_`)}%`;
}

export async function listPage(
  ctx: Ctx,
  places: Places,
  filter: TransactionFilter,
): Promise<Page<TransactionListItem>> {
  validate(filter);
  const limit = Math.min(Math.max(filter.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const cursor = filter.cursor === undefined ? null : decodeCursor(filter.cursor);
  const sql = ctx.tx;
  const onPlace = (id: string | undefined) =>
    id === undefined
      ? sql``
      : sql`and exists (select 1 from nett.ledger_lines l where l.transaction_id = t.id and l.account_id = ${id})`;
  const rows = await sql<{ id: string; purchase_date: unknown; created_at: string }[]>`
    select t.id, t.purchase_date, t.created_at::text as created_at from nett.transactions t
    where true
      ${filter.state === undefined ? sql`and t.state <> 'void'` : sql`and t.state = any(${filter.state}::nett.txn_state[])`}
      ${filter.kind === undefined ? sql`` : sql`and t.kind = any(${filter.kind}::nett.txn_kind[])`}
      ${onPlace(filter.accountId)}
      ${onPlace(filter.categoryId)}
      ${onPlace(filter.personId)}
      ${filter.projectId === undefined ? sql`` : sql`and t.project_id = ${filter.projectId}`}
      ${filter.from === undefined ? sql`` : sql`and t.purchase_date >= ${filter.from}::date`}
      ${filter.to === undefined ? sql`` : sql`and t.purchase_date <= ${filter.to}::date`}
      ${
        filter.search === undefined || filter.search.trim() === ''
          ? sql``
          : sql`and (t.description ilike ${likePattern(filter.search)} or t.merchant ilike ${likePattern(filter.search)})`
      }
      ${
        filter.minAbsMinor === undefined
          ? sql``
          : sql`and exists (select 1 from nett.ledger_lines l join nett.accounts a on a.id = l.account_id
                            where l.transaction_id = t.id and a.kind in ('bank', 'credit_card', 'cash', 'wallet', 'investment')
                              and abs(l.amount_minor) >= ${filter.minAbsMinor})`
      }
      ${cursor === null ? sql`` : sql`and (t.purchase_date, t.created_at, t.id) < (${cursor.d}::date, ${cursor.c}::timestamptz, ${cursor.i}::uuid)`}
    order by t.purchase_date desc, t.created_at desc, t.id desc
    limit ${limit + 1}`;
  const page = rows.slice(0, limit);
  const items = await loadListItems(
    ctx,
    places,
    page.map((r) => r.id),
  );
  const last = page.at(-1);
  return {
    items: page.flatMap((r) => {
      const item = items.get(r.id);
      return item ? [item] : [];
    }),
    nextCursor:
      rows.length > limit && last
        ? encodeCursor({ d: toDate(last.purchase_date), c: last.created_at, i: last.id })
        : null,
  };
}
