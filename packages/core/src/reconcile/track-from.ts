/**
 * Importing from the first day Nett counts (profiles.track_from, docs/DECISIONS.md). Pure.
 *
 * Rows dated before the start are left out, and the statement opens with the running balance at the
 * end of the day before: the printed balance of the last earlier row (or, where it prints none,
 * the opening plus the earlier rows, which a self-consistent file makes the same number). What is
 * imported then adds up with itself and closes exactly where the file does. Call it only on a
 * statement that passed selfCheck, so a broken row before the start is still caught.
 *
 * The rows kept are renumbered from 0 (seq is a row's index in the statement). Fingerprints do not
 * use seq, so an overlapping statement still deduplicates the same rows.
 *
 * Statements list rows in date order; the rows left out are the leading ones dated before the
 * start (a later row dated earlier, out of order, stays in: dropping it would break the running
 * balance).
 */
import type { ParsedStatement, StatementRow } from '../types.ts';

export type TrackedStatement =
  /** No start date, or the statement starts on or after it: import as it is. */
  | { kind: 'all'; statement: ParsedStatement }
  /** `before` leading rows left out; the statement opens on the start date. */
  | { kind: 'from'; statement: ParsedStatement; before: number }
  /** The statement ends before the start: nothing to import. */
  | { kind: 'before_start'; before: number };

/** The row as the kept statement's `seq`-th (a new object: the parsed statement is not changed). */
function renumbered(row: StatementRow, seq: number): StatementRow {
  return {
    seq,
    txnDate: row.txnDate,
    valueDate: row.valueDate,
    description: row.description,
    amount: row.amount,
    balance: row.balance,
  };
}

export function statementFrom(statement: ParsedStatement, trackFrom: string | null): TrackedStatement {
  if (trackFrom === null || statement.periodStart >= trackFrom) return { kind: 'all', statement };
  const firstKept = statement.rows.findIndex((r) => r.txnDate >= trackFrom);
  const before = firstKept === -1 ? statement.rows.length : firstKept;
  if (statement.periodEnd < trackFrom) return { kind: 'before_start', before };
  let { opening } = statement;
  for (const row of statement.rows.slice(0, before)) opening = row.balance ?? opening + row.amount;
  return {
    kind: 'from',
    before,
    statement: {
      ...statement,
      periodStart: trackFrom,
      opening,
      openingDerived: true,
      // seq is a row's index in the statement everywhere downstream (rowClasses, statement_rows).
      rows: statement.rows.slice(before).map((row, i) => renumbered(row, i)),
    },
  };
}
