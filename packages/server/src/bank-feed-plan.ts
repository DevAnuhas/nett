import type { Money, TxnState } from '@nett/core/types.ts';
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
  purchaseOutsideCoverage: boolean;
  action: 'hold' | 'link' | 'observe';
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

function exactLine(row: BankFeedRow, line: FeedLedgerLine): boolean {
  return (
    line.on_account &&
    line.amount_minor === row.amount.minor &&
    line.currency === row.amount.currency &&
    (row.purchaseDate === undefined || line.purchase_date === row.purchaseDate) &&
    (line.statement_row_id === null
      ? row.purchaseDate === line.purchase_date
      : row.bookingDate === line.cleared_on)
  );
}

function basicHold(row: BankFeedRow, batch: BankFeedBatch, ctx: FeedPlanContext): string | null {
  if (row.state !== 'booked') return row.state;
  if (row.amount.currency !== ctx.currency) return 'currency_mismatch';
  if (row.bookingDate === undefined) return 'booking_date_unknown';
  if (!within(row.bookingDate, batch.coverage)) return 'booking_outside_coverage';
  if (row.bookingDate > ctx.today || (row.purchaseDate !== undefined && row.purchaseDate > row.bookingDate)) {
    return 'date_conflict';
  }
  if (ctx.trackFrom !== null && (row.purchaseDate ?? row.bookingDate) < ctx.trackFrom) {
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

function sameValue(row: BankFeedRow, ledger: readonly FeedLedgerLine[]): FeedLedgerLine[] {
  return ledger.filter((line) => Math.abs(line.amount_minor) === Math.abs(row.amount.minor));
}

function eventIdentity(row: BankFeedRow, hinted: readonly FeedLedgerLine[]): string | null {
  if (row.eventId !== undefined) return `event:${row.eventId}`;
  const statement = hinted[0]?.statement_row_id ?? null;
  return statement === null ? null : `statement:${statement}`;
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
  const amountMatches = sameValue(row, ctx.ledger);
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
  return hold('statement_reconciliation_required');
}

export function planBankFeed(batch: BankFeedBatch, context: FeedPlanContext): FeedDecision[] {
  const ctx = { ...context, ledger: context.ledger.filter((line) => line.state !== 'void') };
  const repeated = counts(batch.rows.map((row) => row.eventId));
  const decisions = batch.rows.map((row): FeedDecision => {
    const refusal = basicHold(row, batch, ctx);
    const duplicated = row.eventId !== undefined && (repeated.get(row.eventId) ?? 0) > 1;
    const result = refusal ?? (duplicated ? 'repeated_event_identity' : null);
    const decision = result === null ? decide(row, ctx) : hold(result);
    // A held booked row still competes for its candidate. Pending authorizations are separate.
    const possibleTargets =
      decision.action === 'hold' && row.state === 'booked' && ctx.candidateLimitExceeded !== true
        ? candidateIds(
            ctx.ledger.filter(
              (line) =>
                Math.abs(line.amount_minor) === Math.abs(row.amount.minor) ||
                line.transaction_id === row.matchTransactionId,
            ),
          )
        : decision.candidates;
    return {
      occurrenceId: row.occurrenceId,
      eventId: row.eventId ?? null,
      state: row.state,
      amount: row.amount,
      purchaseDate: row.purchaseDate ?? null,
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
