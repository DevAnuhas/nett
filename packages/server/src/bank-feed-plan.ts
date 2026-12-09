import type { Money, TxnState } from '@nett/core/types.ts';
import { daysBetween } from '@nett/core/ledger/dates.ts';
import { estimateMode, possibleSimilarity } from '@nett/core/reconcile/matching.ts';
import type { BankFeedBatch, BankFeedRow } from './bank-feed-input.ts';

export interface FeedLedgerLine {
  id: string;
  transaction_id: string;
  on_account: boolean;
  amount_minor: number;
  currency: string;
  state: TxnState;
  purchase_date: string;
  cleared_on: string | null;
  statement_row_id: string | null;
  revision: string;
  description?: string;
  merchant?: string | null;
  /** Set when the estimate was converted from another currency (an FX SMS). */
  original_currency?: string | null;
  feed_event_key?: string | null;
}

export interface FeedEvent {
  event_key: string;
  facts: string;
  transaction_id: string | null;
}

export interface FeedPlanContext {
  currency: string;
  candidateLimitExceeded?: boolean;
  today: string;
  trackFrom: string | null;
  verifiedAsOf?: string | null;
  ledger: readonly FeedLedgerLine[];
  events: readonly FeedEvent[];
}

export interface FeedDecision {
  occurrenceId: string;
  eventId: string | null;
  state: BankFeedRow['state'];
  amount: Money;
  bookingDate: string | null;
  purchaseDate: string | null;
  effectiveDate: string | null;
  purchaseOutsideCoverage: boolean;
  action: 'hold' | 'link' | 'observe' | 'create';
  reason: string | null;
  eventKey: string | null;
  transactionId: string | null;
  candidates: string[];
}

export function feedFacts(row: BankFeedRow): string {
  return JSON.stringify([
    row.amount.minor,
    row.amount.currency,
    row.bookingDate ?? null,
    row.purchaseDate ?? null,
    row.effectiveDate ?? null,
  ]);
}

function counts(values: readonly (string | null | undefined)[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const key of values) {
    if (key !== undefined && key !== null) result.set(key, (result.get(key) ?? 0) + 1);
  }
  return result;
}

function within(day: string, coverage: BankFeedBatch['coverage']): boolean {
  return day >= coverage.from && day <= coverage.to;
}

function sameDate(row: BankFeedRow, line: FeedLedgerLine): boolean {
  const date = feedDate(row);
  if (line.statement_row_id === null) return date === line.purchase_date;
  if (row.bookingDate !== undefined) return row.bookingDate === line.cleared_on;
  return date === line.purchase_date || date === line.cleared_on;
}

function exactLine(row: BankFeedRow, line: FeedLedgerLine): boolean {
  return (
    line.on_account &&
    line.amount_minor === row.amount.minor &&
    line.currency === row.amount.currency &&
    (row.purchaseDate === undefined || line.purchase_date === row.purchaseDate) &&
    sameDate(row, line)
  );
}

export function feedDate(row: BankFeedRow): string | null {
  return row.purchaseDate ?? row.effectiveDate ?? row.bookingDate ?? null;
}

function basicHold(row: BankFeedRow, batch: BankFeedBatch, ctx: FeedPlanContext): string | null {
  if (row.state !== 'booked') return row.state;
  if (row.amount.currency !== ctx.currency) return 'currency_mismatch';
  const date = feedDate(row);
  if (date === null) return 'date_unknown';
  if (row.bookingDate !== undefined && !within(row.bookingDate, batch.coverage)) {
    return 'booking_outside_coverage';
  }
  if (
    date > ctx.today ||
    (row.effectiveDate ?? date) > ctx.today ||
    (row.bookingDate !== undefined && (row.bookingDate > ctx.today || date > row.bookingDate))
  ) {
    return 'date_conflict';
  }
  if (ctx.trackFrom !== null && date < ctx.trackFrom) {
    return 'before_tracking';
  }
  return null;
}

type Change = Pick<FeedDecision, 'action' | 'reason' | 'eventKey' | 'transactionId' | 'candidates'>;

function hold(reason: string, candidates: string[] = []): Change {
  return { action: 'hold', reason, eventKey: null, transactionId: null, candidates };
}

function change(
  action: Exclude<Change['action'], 'hold'>,
  eventKey: string,
  transactionId: string | null,
): Change {
  return { action, reason: null, eventKey, transactionId, candidates: [] };
}

function candidateIds(lines: readonly FeedLedgerLine[]): string[] {
  return [...new Set(lines.map((line) => line.transaction_id))].toSorted();
}

export const FEED_MATCH_DAYS = 7;

/** Any supplied feed date within FEED_MATCH_DAYS of the line's purchase or clearing day. */
function nearby(dates: readonly (string | undefined)[], line: FeedLedgerLine): boolean {
  return dates.some(
    (date) =>
      date !== undefined &&
      [line.purchase_date, line.cleared_on].some(
        (day) => day !== null && Math.abs(daysBetween(date, day)) <= FEED_MATCH_DAYS,
      ),
  );
}

function rowDates(row: BankFeedRow): (string | undefined)[] {
  return [row.purchaseDate, row.effectiveDate, row.bookingDate];
}

/**
 * Whether a booked amount could be this ledger line, by the statement matcher's own scoring
 * (`estimateMode`) over a window at least as wide as its own. A missing or empty description on
 * either side cannot rule a match out.
 */
function couldBe(
  amount: Money,
  descriptions: readonly (string | undefined)[],
  line: FeedLedgerLine,
): boolean {
  const fx = (line.original_currency ?? null) !== null && line.original_currency !== line.currency;
  const similarity = possibleSimilarity([line.merchant, line.description], descriptions);
  const estimate = { amount: line.amount_minor, currency: line.currency, fx };
  return estimateMode(amount.minor, estimate, amount.currency, similarity) !== null;
}

function possibleMatch(row: BankFeedRow, line: FeedLedgerLine): boolean {
  if (line.transaction_id === row.matchTransactionId) return true;
  return nearby(rowDates(row), line) && couldBe(row.amount, [row.description], line);
}

export function sourceEventKey(row: BankFeedRow): string | null {
  return row.eventId === undefined ? null : `event:${row.eventId}`;
}

function eventIdentity(row: BankFeedRow, hinted: readonly FeedLedgerLine[]): string | null {
  const statement = hinted[0]?.statement_row_id ?? null;
  return sourceEventKey(row) ?? (statement === null ? null : `statement:${statement}`);
}

function availableCandidates(row: BankFeedRow, ledger: readonly FeedLedgerLine[]): FeedLedgerLine[] {
  const key = sourceEventKey(row);
  return ledger.filter(
    (line) =>
      possibleMatch(row, line) &&
      ((line.feed_event_key ?? null) === null ||
        key === null ||
        line.feed_event_key === key ||
        line.transaction_id === row.matchTransactionId),
  );
}

function knownObservation(row: BankFeedRow, known: FeedEvent, ledger: readonly FeedLedgerLine[]): Change {
  const lines = ledger.filter((line) => line.transaction_id === known.transaction_id && line.on_account);
  const [line] = lines;
  if (
    known.facts !== feedFacts(row) ||
    known.transaction_id === null ||
    lines.length !== 1 ||
    line === undefined ||
    !exactLine(row, line) ||
    (row.matchTransactionId !== undefined && row.matchTransactionId !== known.transaction_id)
  ) {
    return hold('known_event_conflict');
  }
  return change('observe', known.event_key, known.transaction_id);
}

function decide(row: BankFeedRow, ctx: FeedPlanContext): Change {
  if (ctx.candidateLimitExceeded === true) return hold('candidate_limit');
  const amountMatches = availableCandidates(row, ctx.ledger);
  const candidates = candidateIds(amountMatches);
  const hinted = ctx.ledger.filter((line) => line.transaction_id === row.matchTransactionId);
  const key = eventIdentity(row, hinted);
  const known = ctx.events.find((event) => event.event_key === key);
  if (known !== undefined) return knownObservation(row, known, ctx.ledger);
  if (candidates.length > 1) return hold('ambiguous_candidates');
  if (key === null) return hold('missing_event_identity');
  if (row.matchTransactionId !== undefined) {
    const [line] = hinted;
    if (
      hinted.length !== 1 ||
      line === undefined ||
      candidates[0] !== row.matchTransactionId ||
      !exactLine(row, line)
    ) {
      return hold('match_facts_conflict');
    }
    if (ctx.events.some((event) => event.transaction_id === row.matchTransactionId)) {
      return hold('transaction_already_linked');
    }
    return change('link', key, row.matchTransactionId);
  }
  const [line] = amountMatches;
  if (line !== undefined) {
    return hold(
      amountMatches.length === 1 && exactLine(row, line) ? 'verify_existing_match' : 'match_facts_conflict',
    );
  }
  const mostRelevant = row.bookingDate ?? row.effectiveDate ?? feedDate(row);
  const verified = ctx.verifiedAsOf ?? null;
  if (verified !== null && mostRelevant !== null && mostRelevant <= verified) {
    return hold('overlaps_verified_statement');
  }
  return change('create', key, null);
}

/** One side of a possible folded pair: a row of this batch, or a posting an earlier capture made. */
interface FoldPart {
  minor: number;
  currency: string;
  day: string;
  dates: (string | undefined)[];
  /** The batch row to hold; null for an existing feed posting. */
  occurrenceId: string | null;
  eventKey: string | null;
  /** An existing feed posting's transaction, named with the line it may fold into. */
  transactionId: string | null;
}

function batchParts(batch: BankFeedBatch): FoldPart[] {
  return batch.rows.flatMap((row) => {
    const day = feedDate(row);
    if (row.state !== 'booked' || day === null) return [];
    const { minor, currency } = row.amount;
    return [
      {
        minor,
        currency,
        day,
        dates: rowDates(row),
        occurrenceId: row.occurrenceId,
        eventKey: sourceEventKey(row),
        transactionId: null,
      },
    ];
  });
}

function postedParts(ledger: readonly FeedLedgerLine[]): FoldPart[] {
  return ledger.flatMap((line) => {
    const eventKey = line.feed_event_key ?? null;
    if (!line.on_account || eventKey === null) return [];
    const day = line.purchase_date;
    const { amount_minor: minor, currency, transaction_id: transactionId } = line;
    return [{ minor, currency, day, dates: [day], occurrenceId: null, eventKey, transactionId }];
  });
}

/**
 * A bank can book one payment as two same-day rows (a principal and a folded fee) that another
 * source recorded as one line, and the two can arrive in one capture or in two. Any two same-day,
 * same-sign booked movements, a row of this batch with another row or with a posting an earlier
 * capture made, whose exact sum is an existing line that no feed event owns are a possible match,
 * so the batch rows hold. No feed identity plays any part.
 */
interface Fold {
  /** The existing lines the pair may be: the hold's candidates, which compete like any other. */
  lines: string[];
  /** Earlier feed postings the row pairs with, named in the receipt but never competing for. */
  postings: string[];
}

function merged(a: readonly string[], b: readonly string[]): string[] {
  return [...new Set([...a, ...b])].toSorted();
}

function foldedPairs(batch: BankFeedBatch, ledger: readonly FeedLedgerLine[]): Map<string, Fold> {
  const byAmount = new Map<number, FeedLedgerLine[]>();
  for (const line of ledger) {
    if ((line.feed_event_key ?? null) !== null) continue;
    byAmount.set(line.amount_minor, [...(byAmount.get(line.amount_minor) ?? []), line]);
  }
  const rows = batchParts(batch);
  const parts = [...rows, ...postedParts(ledger)];
  const held = new Map<string, Fold>();
  for (const [i, a] of rows.entries()) {
    for (const b of parts.slice(i + 1)) {
      const sameEvent = a.eventKey !== null && a.eventKey === b.eventKey;
      const sameSign = Math.sign(a.minor) === Math.sign(b.minor);
      if (sameEvent || !sameSign || a.currency !== b.currency || a.day !== b.day) continue;
      const lines = (byAmount.get(a.minor + b.minor) ?? []).filter(
        (line) => line.currency === a.currency && nearby([...a.dates, ...b.dates], line),
      );
      if (lines.length === 0) continue;
      const postings = b.transactionId === null ? [] : [b.transactionId];
      for (const id of [a.occurrenceId, b.occurrenceId]) {
        if (id === null) continue;
        const was = held.get(id) ?? { lines: [], postings: [] };
        held.set(id, {
          lines: merged(was.lines, candidateIds(lines)),
          postings: merged(was.postings, postings),
        });
      }
    }
  }
  return held;
}

export function planBankFeed(batch: BankFeedBatch, context: FeedPlanContext): FeedDecision[] {
  const ctx = { ...context, ledger: context.ledger.filter((line) => line.state !== 'void') };
  const repeated = counts(batch.rows.map(sourceEventKey));
  const folded =
    ctx.candidateLimitExceeded === true ? new Map<string, Fold>() : foldedPairs(batch, ctx.ledger);
  const decisions = batch.rows.map((row): FeedDecision => {
    const refusal = basicHold(row, batch, ctx);
    const key = sourceEventKey(row);
    const duplicated = key !== null && (repeated.get(key) ?? 0) > 1;
    const result = refusal ?? (duplicated ? 'repeated_event_identity' : null);
    const decision = result === null ? decide(row, ctx) : hold(result);
    const sums = folded.get(row.occurrenceId)?.lines ?? [];
    if (sums.length > 0 && decision.action === 'create') {
      Object.assign(decision, hold('folded_overlap', sums));
    }
    // A held booked row still competes for its candidate. Pending authorizations are separate.
    const possibleTargets =
      decision.action === 'hold' && row.state === 'booked' && ctx.candidateLimitExceeded !== true
        ? [
            ...new Set([...decision.candidates, ...candidateIds(availableCandidates(row, ctx.ledger))]),
          ].toSorted()
        : decision.candidates;
    return {
      occurrenceId: row.occurrenceId,
      eventId: row.eventId ?? null,
      state: row.state,
      amount: row.amount,
      purchaseDate: row.purchaseDate ?? null,
      effectiveDate: row.effectiveDate ?? null,
      bookingDate: row.bookingDate ?? null,
      purchaseOutsideCoverage: row.purchaseDate !== undefined && !within(row.purchaseDate, batch.coverage),
      ...decision,
      candidates: possibleTargets,
    };
  });
  const targets = counts(
    decisions.flatMap((row) => (row.transactionId === null ? row.candidates : [row.transactionId])),
  );
  for (const row of decisions) {
    if (row.transactionId !== null && (targets.get(row.transactionId) ?? 0) > 1) {
      Object.assign(row, hold('many_to_one', [row.transactionId]));
    }
  }
  // A fold's earlier feed posting is named once the competition is settled, so it never makes an
  // observation of that same posting in this batch look like a second claim on it.
  for (const row of decisions) {
    const postings = folded.get(row.occurrenceId)?.postings ?? [];
    if (row.reason === 'folded_overlap' && postings.length > 0) {
      row.candidates = merged(row.candidates, postings);
    }
  }
  return decisions;
}
