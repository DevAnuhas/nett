/** Import steps 3-6: everything that can hold an import before matching (ARCHITECTURE.md §5.2). */
import { formatShortDate } from '../ledger/dates.ts';
import type { Minor } from '../types.ts';
import type { HeldPlan, ImportCounts, ImportHold, ImportPlanInput } from './import-types.ts';
import { cleanDescription } from './row-context.ts';
import { selfCheck } from './selfcheck.ts';
import type { SelfCheck } from './selfcheck.ts';

export function emptyCounts(rows: number): ImportCounts {
  return {
    rows,
    skippedDuplicates: 0,
    matchedEstimates: 0,
    created: 0,
    feesSplit: 0,
    feeLines: 0,
    transfersPaired: 0,
    refundsLinked: 0,
    fxReplaced: 0,
    flaggedNeverPosted: 0,
    questionsRaised: 0,
    openingAdjusted: false,
  };
}

export function held(hold: ImportHold, check: SelfCheck, counts: ImportCounts): HeldPlan {
  return { status: 'held', hold, selfCheck: check, counts };
}

/** Steps 3-6: everything that can hold the import before any matching happens. */
export function preflight(
  input: ImportPlanInput,
  counts: ImportCounts,
): { check: SelfCheck; hold: ImportHold | null; firstNew: number; effectiveOpening: Minor } {
  const { statement, place } = input;
  const check = selfCheck(statement);
  const none = { check, firstNew: 0, effectiveOpening: statement.opening };
  if (statement.currency !== place.currency) {
    return {
      ...none,
      hold: {
        kind: 'currency_mismatch',
        message: `The statement is in ${statement.currency} but ${place.name} is in ${place.currency}.`,
      },
    };
  }
  if (!check.ok) {
    const f = check.failure ?? null;
    const message =
      f?.kind === 'row_balance'
        ? `Row ${f.seq + 1} (${f.txnDate}, ${cleanDescription(f.description)}) prints a balance that is off by ${f.difference} minor units.`
        : 'The rows do not add up to the closing balance.';
    return { ...none, hold: { kind: 'self_check_failed', message, failure: f } };
  }
  const dup = statement.rows.map((_, i) => input.existingFingerprints.has(input.fingerprints[i] ?? ''));
  const firstNewIndex = dup.indexOf(false);
  const firstNew = firstNewIndex === -1 ? dup.length : firstNewIndex;
  const lateDup = dup.findIndex((d, i) => d && i > firstNew);
  if (lateDup !== -1) {
    return {
      ...none,
      hold: {
        kind: 'self_check_failed',
        message: `The overlap is not contiguous: row ${lateDup + 1} was imported before, but row ${firstNew + 1} above it was not.`,
        failure: null,
      },
    };
  }
  counts.skippedDuplicates = firstNew;
  const effectiveOpening = statement.rows
    .slice(0, firstNew)
    .reduce((sum, r) => sum + r.amount, statement.opening);
  const lastNew = statement.rows.at(-1);
  const cp = input.ledger.latestCheckpoint;
  // Strictly older only: an evening export adding rows on the verified day continues it, and the
  // opening continuity check below still holds a same-day file that does not.
  if (firstNew < statement.rows.length && lastNew && cp && cp.asOf > lastNew.txnDate) {
    return {
      check,
      firstNew,
      effectiveOpening,
      hold: {
        kind: 'older_than_verified',
        message: `${place.name} is already verified to ${formatShortDate(cp.asOf, { withYear: true })}; this file ends on ${formatShortDate(lastNew.txnDate, { withYear: true })}.`,
        verifiedAsOf: cp.asOf,
        lastRowDate: lastNew.txnDate,
      },
    };
  }
  if (input.ledger.hasReconciled && input.ledger.clearedTotal !== effectiveOpening) {
    return {
      check,
      firstNew,
      effectiveOpening,
      hold: {
        kind: 'opening_mismatch',
        message: `The statement opens at ${effectiveOpening} but ${place.name} is verified at ${input.ledger.clearedTotal}${cp ? ` (to ${cp.asOf})` : ''}: a statement in between is probably missing.`,
        statementOpening: effectiveOpening,
        ledgerVerifiedBalance: input.ledger.clearedTotal,
        ledgerVerifiedAsOf: cp?.asOf ?? null,
        difference: effectiveOpening - input.ledger.clearedTotal,
      },
    };
  }
  return { check, firstNew, effectiveOpening, hold: null };
}
