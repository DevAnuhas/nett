/** Spending page URL state -> the server's SpendingQuery. Pure. */
import type { SpendingQuery } from '@nett/server/contracts.ts';
import { isIsoDate } from '@/lib/format/dates';

export type Period = 'cycle' | 'month' | 'custom';
export type GroupBy = 'category' | 'merchant' | 'project';

export interface SpendingView {
  period: Period;
  by: GroupBy;
  from: string | null;
  to: string | null;
  query: SpendingQuery;
}

type Params = Record<string, string | string[] | undefined>;

const GROUPS: readonly GroupBy[] = ['category', 'merchant', 'project'];
const PERIODS: readonly Period[] = ['cycle', 'month', 'custom'];

function one(params: Params, key: string): string | null {
  const value = params[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

export function parseSpendingView(params: Params, today: string): SpendingView {
  const by: GroupBy = GROUPS.find((g) => g === one(params, 'by')) ?? 'category';
  let period: Period = PERIODS.find((p) => p === one(params, 'period')) ?? 'cycle';
  let from: string | null = null;
  let to: string | null = null;
  if (period === 'month') {
    from = `${today.slice(0, 7)}-01`;
    to = today;
  }
  if (period === 'custom') {
    const a = one(params, 'from');
    const b = one(params, 'to');
    from = a !== null && isIsoDate(a) ? a : null;
    to = b !== null && isIsoDate(b) ? b : null;
    if (from === null || to === null) period = 'cycle';
    else if (from > to) [from, to] = [to, from];
  }
  if (period === 'cycle') {
    from = null;
    to = null;
  }
  const query: SpendingQuery = { groupBy: by, includeProjects: by === 'project' };
  if (from !== null) query.from = from;
  if (to !== null) query.to = to;
  return { period, by, from, to, query };
}

export function spendingHref(view: Pick<SpendingView, 'period' | 'by' | 'from' | 'to'>): string {
  const params = new URLSearchParams();
  if (view.period !== 'cycle') params.set('period', view.period);
  if (view.period === 'custom' && view.from !== null && view.to !== null) {
    params.set('from', view.from);
    params.set('to', view.to);
  }
  if (view.by !== 'category') params.set('by', view.by);
  const qs = params.toString();
  return qs === '' ? '/spending' : `/spending?${qs}`;
}
