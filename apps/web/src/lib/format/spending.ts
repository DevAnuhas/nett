/** Turns a spending report into the few rows Home shows. Exact integer percentages, no floats on money. */
import type { Money } from '@nett/core/types.ts';
import type { SpendingReport } from '@nett/server/contracts.ts';

export interface SpendingRow {
  key: string;
  label: string;
  total: Money;
  count: number;
  /** Only categories with a cap get a bar: how much of the cap is used (0-100, clamped). */
  cap: { limit: Money; fill: number; over: boolean } | null;
}

export interface SpendingSummary {
  rows: SpendingRow[];
  /** Categories not shown. */
  more: number;
}

function percent(part: number, whole: number): number {
  if (whole <= 0 || part <= 0) return 0;
  return Number((BigInt(part) * 100n) / BigInt(whole));
}

export function spendingSummary(report: SpendingReport, limit = 4): SpendingSummary {
  const groups = report.groups
    .filter((g) => g.total.minor > 0)
    .toSorted((a, b) => b.total.minor - a.total.minor);
  const rows = groups.slice(0, limit).map((g): SpendingRow => {
    const cap =
      g.cap === null || g.cap.minor <= 0
        ? null
        : {
            limit: g.cap,
            fill: Math.min(100, percent(g.total.minor, g.cap.minor)),
            over: g.total.minor > g.cap.minor,
          };
    return { key: g.key, label: g.label, total: g.total, count: g.count, cap };
  });
  return { rows, more: Math.max(0, groups.length - rows.length) };
}
