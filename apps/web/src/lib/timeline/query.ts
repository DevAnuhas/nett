/**
 * Timeline URL state. Everything lives in the query string so a filtered view, or an open
 * transaction, is a shareable, back-button-friendly URL. Pure.
 */
import { TXN_STATES } from '@nett/core/types.ts';
import type { TxnState } from '@nett/core/types.ts';
import type { TransactionFilter } from '@nett/server/contracts.ts';
import { isIsoDate } from '@/lib/format/dates';

export interface TimelineQuery {
  search: string;
  account: string | null;
  category: string | null;
  person: string | null;
  state: TxnState | null;
  from: string | null;
  to: string | null;
  cursor: string | null;
  /** The transaction open in the sheet. */
  open: string | null;
}

export type RawParams = Record<string, string | string[] | undefined>;

const ID = /^[0-9a-f-]{36}$/iu;
export const PAGE_SIZE = 50;

function text(params: RawParams, key: string): string | null {
  const value = params[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

function id(params: RawParams, key: string): string | null {
  const value = text(params, key);
  return value !== null && ID.test(value) ? value : null;
}

function date(params: RawParams, key: string): string | null {
  const value = text(params, key);
  return value !== null && isIsoDate(value) ? value : null;
}

export function parseTimelineQuery(params: RawParams): TimelineQuery {
  const state = text(params, 'state');
  let from = date(params, 'from');
  let to = date(params, 'to');
  if (from !== null && to !== null && from > to) [from, to] = [to, from];
  return {
    search: (text(params, 'q') ?? '').slice(0, 100),
    account: id(params, 'account'),
    category: id(params, 'category'),
    person: id(params, 'person'),
    state: TXN_STATES.find((s) => s === state) ?? null,
    from,
    to,
    cursor: text(params, 'cursor'),
    open: id(params, 't'),
  };
}

export function toFilter(query: TimelineQuery): TransactionFilter {
  const filter: TransactionFilter = { limit: PAGE_SIZE };
  if (query.search !== '') filter.search = query.search;
  if (query.account !== null) filter.accountId = query.account;
  if (query.category !== null) filter.categoryId = query.category;
  if (query.person !== null) filter.personId = query.person;
  if (query.state !== null) filter.state = [query.state];
  if (query.from !== null) filter.from = query.from;
  if (query.to !== null) filter.to = query.to;
  if (query.cursor !== null) filter.cursor = query.cursor;
  return filter;
}

/** True when anything narrows the list (the sheet and the page cursor do not count). */
export function isFiltered(query: TimelineQuery): boolean {
  return (
    query.search !== '' ||
    query.account !== null ||
    query.category !== null ||
    query.person !== null ||
    query.state !== null ||
    query.from !== null ||
    query.to !== null
  );
}

/** '/timeline?…' for this query with some fields changed. Changing a filter resets paging. */
export function timelineHref(query: TimelineQuery, changes: Partial<TimelineQuery>): string {
  const next = { ...query, ...changes };
  const filterChanged = Object.keys(changes).some((k) => k !== 'open' && k !== 'cursor');
  if (filterChanged) next.cursor = null;
  const params = new URLSearchParams();
  if (next.search !== '') params.set('q', next.search);
  if (next.account !== null) params.set('account', next.account);
  if (next.category !== null) params.set('category', next.category);
  if (next.person !== null) params.set('person', next.person);
  if (next.state !== null) params.set('state', next.state);
  if (next.from !== null) params.set('from', next.from);
  if (next.to !== null) params.set('to', next.to);
  if (next.cursor !== null) params.set('cursor', next.cursor);
  if (next.open !== null) params.set('t', next.open);
  const qs = params.toString();
  return qs === '' ? '/timeline' : `/timeline?${qs}`;
}
