/** Spending aggregation with per-category caps (ARCHITECTURE.md §5.7, §5.8 "Caps"). */
import type { Minor } from '../types.ts';
import { PlanningError } from './dates.ts';

/** One expense line, already filtered to the view (personal or with projects) and period. */
export interface SpendingLine {
  transactionId: string;
  /** Group key: category id, merchant, project id or date. */
  key: string;
  label: string;
  /** + spent, − refunded. */
  amountMinor: Minor;
}

export interface SpendingGroup {
  key: string;
  label: string;
  totalMinor: Minor;
  /** Distinct transactions in the group. */
  count: number;
  capMinor: Minor | null;
  capUsedBps: number | null;
}

export interface SpendingAggregate {
  totalMinor: Minor;
  groups: SpendingGroup[];
}

/**
 * Share of a cap used, in basis points, rounded down, so it reaches 10000 exactly when spending
 * reaches the cap. Refunds that outweigh spending show 0, not a negative share.
 */
export function capUsedBps(totalMinor: Minor, capMinor: Minor): number {
  if (!Number.isSafeInteger(capMinor) || capMinor <= 0) {
    throw new PlanningError(`cap must be positive: ${capMinor}`);
  }
  if (totalMinor <= 0) return 0;
  return Number((BigInt(totalMinor) * 10_000n) / BigInt(capMinor));
}

export interface AggregateOptions {
  /** Cap per group key (categories only). */
  caps: ReadonlyMap<string, Minor>;
  /** 'total': biggest first (ties by label); 'key': ascending key (chronological for days). */
  order: 'total' | 'key';
}

export function aggregateSpending(lines: readonly SpendingLine[], opts: AggregateOptions): SpendingAggregate {
  const groups = new Map<string, { label: string; totalMinor: Minor; txns: Set<string> }>();
  let totalMinor = 0;
  for (const line of lines) {
    if (!Number.isSafeInteger(line.amountMinor)) {
      throw new PlanningError(`not a safe integer: ${line.amountMinor}`);
    }
    totalMinor += line.amountMinor;
    const group = groups.get(line.key) ?? { label: line.label, totalMinor: 0, txns: new Set<string>() };
    group.totalMinor += line.amountMinor;
    group.txns.add(line.transactionId);
    groups.set(line.key, group);
  }
  const result: SpendingGroup[] = [...groups].map(([key, g]) => {
    const cap = opts.caps.get(key) ?? null;
    return {
      key,
      label: g.label,
      totalMinor: g.totalMinor,
      count: g.txns.size,
      capMinor: cap,
      capUsedBps: cap === null ? null : capUsedBps(g.totalMinor, cap),
    };
  });
  result.sort((a, b) => {
    if (opts.order === 'key') return byKey(a, b);
    if (a.totalMinor !== b.totalMinor) return b.totalMinor - a.totalMinor;
    return a.label.localeCompare(b.label) || byKey(a, b);
  });
  return { totalMinor, groups: result };
}

/** Code-point order (not locale): keys are ids and ISO dates. */
function byKey(a: SpendingGroup, b: SpendingGroup): number {
  if (a.key === b.key) return 0;
  return a.key < b.key ? -1 : 1;
}
