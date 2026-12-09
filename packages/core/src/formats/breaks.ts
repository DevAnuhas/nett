/**
 * The checks on lines skipped at a statement's page breaks (docs/learned-formats.md §4), once apply
 * knows the opening: each balance line must be the running balance where it stands, and when the
 * closing is derived from the last payment's balance, nothing skipped or dropped may come after
 * that payment in date order, since only a printed closing can prove nothing was lost there. Pure.
 */
import type { Minor, ParsedStatement } from '../types.ts';
import { cellText } from '../parsers/shared/sheet.ts';
import { startsWithLabel } from './cells.ts';
import { failure } from './checks.ts';
import type { FormatFailure } from './checks.ts';
import type { RowOrder } from './dates.ts';
import type { TemplateDraft } from './statement-template.ts';
import type { Cell, StatementTable } from './table.ts';

/** A PDF's 0-based rows as the 1-based lines apply reports. */
export function linesOf(rows: readonly number[] | undefined): Set<number> {
  return new Set((rows ?? []).map((r) => r + 1));
}

/** A line that starts with a label the template learned for a total, or with an end marker. */
export function startsWithTotal(cells: readonly Cell[], template: TemplateDraft): boolean {
  const first = cells.find((c) => cellText(c) !== '');
  const labels = [template.labels.totalOut, template.labels.totalIn, ...template.endMarkers].filter(
    (l): l is string => l !== null,
  );
  return labels.some((l) => startsWithLabel(first, l));
}

/**
 * A line that may be a page total (§4): the PDF reader marked it, or it starts with a total's label
 * or an end marker. One test for date inference and for reading, so the two never disagree.
 */
export function markedAsTotal(
  row: { line: number; cells: readonly Cell[] },
  template: TemplateDraft,
  pageTotals: ReadonlySet<number>,
): boolean {
  return pageTotals.has(row.line) || startsWithTotal(row.cells, template);
}

/** A line skipped because it checks against the running balance (§4). */
export interface BalanceLine {
  line: number;
  balance: Minor;
  /** Payments read before it, in the file's order. */
  before: number;
}

export interface Skips {
  balanceLines: readonly BalanceLine[];
  /** Every skipped line, by the payments read before it in the file's order. */
  skippedBefore: readonly number[];
  /** The 1-based lines of the payments, in the file's order. */
  lines: readonly number[];
}

/** The first failure among the skipped lines, or null. */
export function checkSkips(at: {
  order: RowOrder;
  read: Skips;
  statement: ParsedStatement;
  table: StatementTable;
}): FormatFailure | null {
  const { read, statement, table } = at;
  const newest = at.order === 'newest_first';
  const n = statement.rows.length;
  for (const b of read.balanceLines) {
    const count = newest ? n - b.before : b.before;
    const expected = statement.rows.slice(0, count).reduce((sum, r) => sum + r.amount, statement.opening);
    // Held as any unread row is: the line isn't what its balance says it is.
    if (b.balance !== expected) {
      return failure(
        'unread_row',
        `Row ${b.line} of the file prints a balance that isn’t the balance of the payments before it.`,
        { line: b.line },
      );
    }
  }
  if (!statement.closingDerived) return null;
  const edge = newest ? 0 : n;
  const firstLine = read.lines[0] ?? 0;
  const lastLine = read.lines.at(-1) ?? 0;
  const droppedAfter = (table.pdf?.dropped ?? []).some(
    (d) => d.couldHidePayment && (newest ? d.afterRow < firstLine - 1 : d.afterRow >= lastLine - 1),
  );
  if (!read.skippedBefore.includes(edge) && !droppedAfter) return null;
  return failure(
    'unverifiable',
    'This file prints no closing balance and leaves a line out after its last payment, so Nett can’t prove nothing is missing.',
  );
}
