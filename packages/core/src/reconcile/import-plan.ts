/**
 * The pure statement-import planner (ARCHITECTURE.md §5.2 steps 3-13). Takes plain data, returns
 * either a hold (with exactly what does not add up) or the full plan the server writes in one
 * transaction. Nothing here touches IO.
 */
import type { Minor, RowClass, StatementRow } from '../types.ts';
import type {
  ImportPlan,
  ImportPlanInput,
  PlannedMatch,
  ReconciledPlan,
  RowOutcome,
} from './import-types.ts';
import { emptyCounts, held, preflight } from './import-preflight.ts';
import { planMatches } from './import-match.ts';
import {
  feeLinks,
  originalsFromRecent,
  planNeverPosted,
  planOpening,
  registerCreatedOriginal,
} from './import-post.ts';
import { createForRow, isRefundLike } from './import-rows.ts';
import { settleMatchedByAlias } from './row-transfers.ts';
import type { RowState } from './row-context.ts';
import type { PendingLine, TxnRef } from './types.ts';

export { FEE_LINK_WINDOW_DAYS, NEVER_POSTED_GRACE_DAYS } from './import-post.ts';

const UNKNOWN: RowClass = { kind: 'unknown' };

/** Steps 8-10 for every unmatched row; refund-like credits last so their originals exist. */
function createRows(
  state: RowState,
  newRows: readonly StatementRow[],
  matches: readonly PlannedMatch[],
): { refs: Map<number, TxnRef>; outcomes: Map<number, RowOutcome> } {
  const classOf = (row: StatementRow): RowClass => state.input.rowClasses[row.seq] ?? UNKNOWN;
  const refs = new Map<number, TxnRef>();
  const outcomes = new Map<number, RowOutcome>();
  for (const p of matches) {
    refs.set(p.rowSeq, { kind: 'existing', transactionId: p.transactionId });
    outcomes.set(p.rowSeq, p.outcome);
  }
  // File order, so a person's balance at each row includes the rows above it; refund-like credits
  // wait until their originals exist.
  const matchBySeq = new Map(matches.map((m) => [m.rowSeq, m]));
  const deferred: StatementRow[] = [];
  const create = (row: StatementRow): void => {
    const ref = createForRow(state, row, classOf(row));
    if (ref === 'paired') {
      const pairing = state.pairings.at(-1);
      if (pairing) refs.set(row.seq, { kind: 'existing', transactionId: pairing.transactionId });
      outcomes.set(row.seq, 'paired');
    } else {
      refs.set(row.seq, ref);
      outcomes.set(row.seq, 'created');
      registerCreatedOriginal(state, ref, row);
    }
  };
  for (const row of newRows) {
    const match = matchBySeq.get(row.seq);
    if (match) settleMatchedByAlias(state, row, match);
    else if (isRefundLike(row, classOf(row))) deferred.push(row);
    else create(row);
  }
  for (const row of deferred) create(row);
  feeLinks(
    state,
    newRows.flatMap((row) => {
      const ref = refs.get(row.seq);
      return ref ? [{ row, cls: classOf(row), ref }] : [];
    }),
  );
  return { refs, outcomes };
}

function sum(values: readonly { amount: Minor }[]): Minor {
  return values.reduce((total, v) => total + v.amount, 0);
}

export function planImport(input: ImportPlanInput): ImportPlan {
  const { statement } = input;
  const counts = emptyCounts(statement.rows.length);
  const pre = preflight(input, counts);
  if (pre.hold) return held(pre.hold, pre.check, counts);
  if (
    input.rowClasses.length !== statement.rows.length ||
    input.fingerprints.length !== statement.rows.length
  ) {
    throw new RangeError('rowClasses and fingerprints must align with the statement rows');
  }
  const first = !input.ledger.hasReconciled;
  const newRows = statement.rows.slice(pre.firstNew);
  const starting = new Set(input.startingBalanceTxnIds);
  const candidates: PendingLine[] = input.pending.filter(
    (l) => !starting.has(l.transactionId) && l.state !== 'void',
  );

  const matched = planMatches(input, newRows, candidates, counts);
  const matchedLines = new Set(matched.matches.map((p) => p.lineId));
  const state: RowState = {
    input,
    created: [],
    links: [],
    pairings: [],
    usedClearing: new Set(),
    originals: [...originalsFromRecent(input), ...matched.originals],
    personDelta: new Map(),
    counts,
  };
  const { outcomes } = createRows(state, newRows, matched.matches);

  const opening = first
    ? planOpening(input, candidates, { matchedLines, effectiveOpening: pre.effectiveOpening, counts })
    : null;
  const folded = new Set(opening?.foldLineIds);
  const neverPosted = planNeverPosted(input, candidates, { matchedLines, folded, first, state });

  const openingTotal = first
    ? (opening?.plug?.lines[0]?.amount ?? 0) + sum(candidates.filter((l) => folded.has(l.lineId)))
    : input.ledger.clearedTotal;
  const expectedClearedTotal = openingTotal + sum(newRows);
  if (expectedClearedTotal !== statement.closing) {
    throw new Error(
      `planner invariant: cleared total ${expectedClearedTotal} != closing ${statement.closing}`,
    );
  }
  const plan: ReconciledPlan = {
    status: 'reconciled',
    selfCheck: pre.check,
    rows: newRows.map((r) => ({
      seq: r.seq,
      fingerprint: input.fingerprints[r.seq] ?? '',
      outcome: outcomes.get(r.seq) ?? 'created',
    })),
    matches: matched.matches,
    pairings: state.pairings,
    created: state.created,
    links: state.links,
    opening,
    neverPosted,
    learnedRates: matched.rates,
    checkpoint: { asOf: statement.periodEnd, balance: statement.closing },
    expectedClearedTotal,
    counts,
  };
  return plan;
}
