/** Turns a spending report into the few rows Home shows. Exact integer percentages, no floats on money. */
import type { Money } from '@nett/core/types.ts';
import type { SpendingReport } from '@nett/server/contracts.ts';

export interface SpendingRow {
  key: string;
  label: string;
  total: Money;
  count: number;
  /** 0-100: bar length. Share of the cap when there is one, else of the largest category. */
  fill: number;
  cap: Money | null;
  over: boolean;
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
  const largest = groups[0]?.total.minor ?? 0;
  const rows = groups.slice(0, limit).map((g): SpendingRow => {
    const capped = g.cap !== null && g.cap.minor > 0;
    const usedPercent =
      capped && g.cap !== null ? percent(g.total.minor, g.cap.minor) : percent(g.total.minor, largest);
    return {
      key: g.key,
      label: g.label,
      total: g.total,
      count: g.count,
      fill: Math.min(100, usedPercent),
      cap: capped ? g.cap : null,
      over: capped && g.cap !== null && g.total.minor > g.cap.minor,
    };
  });
  return { rows, more: Math.max(0, groups.length - rows.length) };
}
