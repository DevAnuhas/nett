import type { Money, TxnState } from '@nett/core/types.ts';
import { daysBetween } from '@nett/core/ledger/dates.ts';
import { normalizeMerchant } from '@nett/core/parsers/index.ts';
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
  posting: BankFeedRow['posting'] | null;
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
  if (row.posting?.role === 'fee' && row.amount.minor > 0) return 'posting_role_conflict';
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

function possibleMatch(row: BankFeedRow, line: FeedLedgerLine): boolean {
  if (line.transaction_id === row.matchTransactionId) return true;
  const dates = [row.purchaseDate, row.effectiveDate, row.bookingDate];
  const nearby = dates.some(
    (date) =>
      date !== undefined &&
      [line.purchase_date, line.cleared_on].some(
        (day) => day !== null && Math.abs(daysBetween(date, day)) <= FEED_MATCH_DAYS,
      ),
  );
  if (!nearby) return false;
  const difference = Math.abs(Math.abs(line.amount_minor) - Math.abs(row.amount.minor));
  if (difference <= 1) return true;
  const name = row.description === undefined ? '' : normalizeMerchant(row.description);
  return name.length > 0 && line.description !== undefined && name === normalizeMerchant(line.description);
}

export function sourceEventKey(row: BankFeedRow): string | null {
  if (row.eventId !== undefined) return `event:${row.eventId}`;
  return row.posting === undefined ? null : `group:${row.posting.groupId}:${row.posting.role}`;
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

function foldedOverlap(row: BankFeedRow, batch: BankFeedBatch, ledger: readonly FeedLedgerLine[]): string[] {
  if (row.posting === undefined || row.state !== 'booked') return [];
  const group = batch.rows.filter((item) => item.posting?.groupId === row.posting?.groupId);
  if (
    group.length !== 2 ||
    group.some(
      (item) =>
        item.state !== 'booked' ||
        item.amount.currency !== row.amount.currency ||
        Math.sign(item.amount.minor) !== Math.sign(row.amount.minor),
    )
  ) {
    return [];
  }
  const total = group.reduce((sum, item) => sum + BigInt(item.amount.minor), 0n);
  return candidateIds(
    ledger.filter(
      (line) =>
        (line.feed_event_key ?? null) === null &&
        BigInt(line.amount_minor) === total &&
        possibleMatch(
          {
            ...row,
            amount: { minor: line.amount_minor, currency: row.amount.currency },
          },
          line,
        ),
    ),
  );
}

export function planBankFeed(batch: BankFeedBatch, context: FeedPlanContext): FeedDecision[] {
  const ctx = { ...context, ledger: context.ledger.filter((line) => line.state !== 'void') };
  const repeated = counts(batch.rows.map(sourceEventKey));
  const decisions = batch.rows.map((row): FeedDecision => {
    const refusal = basicHold(row, batch, ctx);
    const key = sourceEventKey(row);
    const duplicated = key !== null && (repeated.get(key) ?? 0) > 1;
    const result = refusal ?? (duplicated ? 'repeated_event_identity' : null);
    const decision = result === null ? decide(row, ctx) : hold(result);
    const folded = ctx.candidateLimitExceeded === true ? [] : foldedOverlap(row, batch, ctx.ledger);
    if (folded.length > 0 && decision.action !== 'observe') {
      Object.assign(decision, hold('folded_posting_overlap', folded));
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
      posting: row.posting ?? null,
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
  return decisions;
}
