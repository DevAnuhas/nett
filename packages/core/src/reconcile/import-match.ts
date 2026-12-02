/** Import step 7 in the plan: matched estimates, FX replacement + learned rates, amount mismatches. */
import { rescaleLines } from '../ledger/drafts.ts';
import { impliedRatePpm } from '../money.ts';
import { amountMismatchQuestion } from '../questions/drafts.ts';
import type { Minor, RowClass, StatementRow } from '../types.ts';
import type { ImportCounts, ImportPlanInput, PlannedMatch } from './import-types.ts';
import { classifyByRow } from './match-classify.ts';
import { originalFromLine } from './import-post.ts';
import { matchEstimates } from './matching.ts';
import type { Match } from './matching.ts';
import { cleanDescription, rowMerchant } from './row-context.ts';
import type { LearnedRate, PendingLine, PlannedQuestion } from './types.ts';

function planMatch(
  input: ImportPlanInput,
  m: Match,
  row: StatementRow,
  counts: ImportCounts,
): { match: PlannedMatch; rate: LearnedRate | null } {
  const { line } = m;
  let lineAmounts: { lineId: string; amount: Minor }[] = [];
  let rate: LearnedRate | null = null;
  let question: PlannedQuestion | null = null;
  if (m.mode !== 'exact') {
    const index = line.lines.findIndex((l) => l.lineId === line.lineId);
    lineAmounts = rescaleLines(line.lines, index, row.amount)
      .filter((l, i) => l.amount !== line.lines[i]?.amount)
      .map((l) => ({ lineId: l.lineId, amount: l.amount }));
  }
  if (m.mode === 'fx' && line.original) {
    counts.fxReplaced += 1;
    rate = {
      accountId: input.place.id,
      from: line.original.currency,
      to: input.place.currency,
      ratePpm: impliedRatePpm(line.original.minor, row.amount, line.original.currency, input.place.currency),
      observedOn: row.txnDate,
    };
  }
  if (m.mode === 'mismatch') {
    question = {
      draft: amountMismatchQuestion({
        env: input.context.env,
        transactionId: line.transactionId,
        counterparty: line.merchant ?? cleanDescription(line.description),
        date: line.purchaseDate,
        statementAmount: { minor: Math.abs(row.amount), currency: input.place.currency },
        estimateAmount: { minor: Math.abs(line.amount), currency: input.place.currency },
      }),
    };
    counts.questionsRaised += 1;
  }
  counts.matchedEstimates += 1;
  return {
    match: {
      rowSeq: row.seq,
      lineId: line.lineId,
      transactionId: line.transactionId,
      outcome: line.onUnassigned ? 'joined' : 'matched',
      mode: m.mode,
      moveToPlace: line.onUnassigned,
      lineAmounts,
      fxRatePpm: rate?.ratePpm ?? null,
      question,
      postedDate: row.txnDate,
      classification: classifyByRow(input, line, row),
      unclassified: line.unclassified === true,
      personCredit: null,
    },
    rate,
  };
}

/** Matches new rows to pending estimates and plans what each match changes. */
export function planMatches(
  input: ImportPlanInput,
  newRows: readonly StatementRow[],
  candidates: readonly PendingLine[],
  counts: ImportCounts,
): { matches: PlannedMatch[]; rates: LearnedRate[]; originals: ReturnType<typeof originalFromLine>[] } {
  const classOf = (row: StatementRow): RowClass | undefined => input.rowClasses[row.seq];
  const found = matchEstimates(
    newRows.map((row) => ({
      seq: row.seq,
      txnDate: row.txnDate,
      valueDate: row.valueDate,
      amount: row.amount,
      description: row.description,
      merchant: rowMerchant(classOf(row)),
    })),
    candidates,
    input.place.currency,
  );
  const bySeq = new Map(newRows.map((r) => [r.seq, r]));
  const matches: PlannedMatch[] = [];
  const rates: LearnedRate[] = [];
  const originals: ReturnType<typeof originalFromLine>[] = [];
  for (const m of found) {
    const row = bySeq.get(m.rowSeq);
    if (!row) throw new Error(`matched row ${m.rowSeq} is not a new row`);
    const planned = planMatch(input, m, row, counts);
    matches.push(planned.match);
    if (planned.rate) rates.push(planned.rate);
    originals.push(originalFromLine(m.line, row));
  }
  return { matches, rates, originals };
}
