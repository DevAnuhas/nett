/**
 * Validation of a learned statement (docs/learned-formats.md §4): every rule a statement read with a
 * learned template must pass before `importStatement` sees it. The first failure is returned, with
 * the exact row and difference where there is one. Pure, never throws.
 *
 * `importStatement` then runs its own self-check and reconciliation, as for any plug-in's file.
 */
import { selfCheck } from '../reconcile/selfcheck.ts';
import type { Minor, ParsedStatement, StatementRow } from '../types.ts';
import type { ApplyFacts } from './apply.ts';
import { failure, plainAmount } from './checks.ts';
import type { FormatFailure } from './checks.ts';

/** With an opening derived from the first row, a second row must show the template's signs. */
const MIN_ROWS_WITH_DERIVED_OPENING = 2;

function lineOf(facts: ApplyFacts, seq: number): number | undefined {
  return facts.lines[seq];
}

function rowLabel(row: StatementRow, facts: ApplyFacts): string {
  const line = lineOf(facts, row.seq);
  return `Row ${line ?? row.seq + 1} (${row.txnDate}, ${row.description || 'no description'})`;
}

function countCheck(statement: ParsedStatement, facts: ApplyFacts): FormatFailure | null {
  const read = statement.rows.length + facts.summaryRows;
  if (read === facts.amountRows) return null;
  return failure(
    'unread_row',
    `The file has ${facts.amountRows} rows with amounts, and Nett read ${read} of them.`,
  );
}

function dateChecks(statement: ParsedStatement, facts: ApplyFacts, today: string): FormatFailure | null {
  for (const row of statement.rows) {
    if (row.txnDate > today) {
      return failure('bad_date', `${rowLabel(row, facts)} is dated after today.`, lineField(facts, row));
    }
    const prev = statement.rows[row.seq - 1];
    if (prev !== undefined && prev.txnDate > row.txnDate) {
      return failure(
        'date_order',
        `${rowLabel(row, facts)} is dated before the row above it.`,
        lineField(facts, row),
      );
    }
    const { period } = facts.printed;
    if (period !== null && (row.txnDate < period.start || row.txnDate > period.end)) {
      return failure(
        'outside_period',
        `${rowLabel(row, facts)} is outside the statement period (${period.start} to ${period.end}).`,
        lineField(facts, row),
      );
    }
  }
  return null;
}

function lineField(facts: ApplyFacts, row: StatementRow): { line?: number } {
  const at = lineOf(facts, row.seq);
  return at === undefined ? {} : { line: at };
}

function verifiable(statement: ParsedStatement, facts: ApplyFacts): FormatFailure | null {
  const balances = statement.rows.some((r) => r.balance !== null);
  const printedEnds = facts.printed.opening !== null && facts.printed.closing !== null;
  if (!balances && !printedEnds) {
    return failure('unverifiable', 'This file prints no balances, so Nett can’t check that its rows add up.');
  }
  if (statement.openingDerived && statement.rows.length < MIN_ROWS_WITH_DERIVED_OPENING) {
    return failure(
      'unverifiable',
      'This file has one payment and no opening balance, so Nett can’t check which way the money went.',
    );
  }
  return null;
}

function chain(statement: ParsedStatement, facts: ApplyFacts): FormatFailure | null {
  const check = selfCheck(statement);
  const f = check.failure;
  if (check.ok || f === undefined) return null;
  const c = statement.currency;
  if (f.kind === 'row_balance') {
    const row = statement.rows[f.seq];
    const label = row === undefined ? `Row ${f.seq + 1}` : rowLabel(row, facts);
    return failure(
      'balance_chain',
      `${label} doesn’t add up: the balance before it plus its amount is ${plainAmount(f.expected, c)}, and the file prints ${plainAmount(f.printed, c)}.`,
      { selfCheck: f, ...(row === undefined ? {} : lineField(facts, row)) },
    );
  }
  return failure(
    'closing',
    `The rows add up to a closing balance of ${plainAmount(f.expected, c)}, and the file prints ${plainAmount(f.printed, c)}.`,
    { selfCheck: f },
  );
}

function sum(rows: readonly StatementRow[], keep: (amount: Minor) => boolean): Minor {
  let total = 0;
  for (const r of rows) if (keep(r.amount)) total += Math.abs(r.amount);
  return total;
}

function totals(statement: ParsedStatement, facts: ApplyFacts): FormatFailure | null {
  const c = statement.currency;
  const { totalOut, totalIn } = facts.printed;
  const out = sum(statement.rows, (a) => a < 0);
  if (totalOut !== null && out !== totalOut) {
    return failure(
      'totals',
      `Money out adds up to ${plainAmount(out, c)}, and the file prints a total of ${plainAmount(totalOut, c)}.`,
      { expected: out, printed: totalOut },
    );
  }
  const into = sum(statement.rows, (a) => a > 0);
  if (totalIn !== null && into !== totalIn) {
    return failure(
      'totals',
      `Money in adds up to ${plainAmount(into, c)}, and the file prints a total of ${plainAmount(totalIn, c)}.`,
      { expected: into, printed: totalIn },
    );
  }
  return null;
}

/** With a running balance, two rows identical in every field cannot both be real. */
function duplicates(statement: ParsedStatement, facts: ApplyFacts): FormatFailure | null {
  const seen = new Set<string>();
  for (const row of statement.rows) {
    if (row.balance === null) continue;
    const key = JSON.stringify([row.txnDate, row.description, row.amount, row.balance]);
    if (seen.has(key)) {
      return failure('duplicate_row', `${rowLabel(row, facts)} appears twice.`, lineField(facts, row));
    }
    seen.add(key);
  }
  return null;
}

function movement(statement: ParsedStatement): FormatFailure | null {
  return statement.rows.some((r) => r.amount !== 0)
    ? null
    : failure('no_movement', 'Every amount Nett read is zero, so the columns were read wrong.');
}

/**
 * Every rule of §4, in order: rows exist, every row with an amount was read, dates are real, in
 * order and inside the printed period, the signs can be checked, the running balance and the
 * closing add up, the printed totals agree, no duplicate rows, and money moves. Null when it passes.
 */
export function validateLearnedStatement(
  statement: ParsedStatement,
  facts: ApplyFacts,
  ctx: { today: string },
): FormatFailure | null {
  if (statement.rows.length === 0) return failure('no_rows', 'Nett found no payments in this file.');
  return (
    countCheck(statement, facts) ??
    dateChecks(statement, facts, ctx.today) ??
    verifiable(statement, facts) ??
    chain(statement, facts) ??
    totals(statement, facts) ??
    duplicates(statement, facts) ??
    movement(statement)
  );
}
