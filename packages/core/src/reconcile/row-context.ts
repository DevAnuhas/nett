/** Shared state and small helpers for planning statement rows. */
import { minDate } from '../ledger/dates.ts';
import { movement } from '../ledger/drafts.ts';
import type { Counter, DraftMeta, MoneyLeg } from '../ledger/drafts.ts';
import type { MovementFacts, OptionPool } from '../questions/choices.ts';
import { normalizePattern, stripVolatile, textKey } from '../rules/text.ts';
import type { ClassifySubject } from '../rules/match.ts';
import type { PlaceRef, RowClass, StatementRow, TxnDraft, TxnKind } from '../types.ts';
import { byId } from './actions.ts';
import type { ImportCounts, ImportPlanInput, PlannedLink, PlannedPairing } from './import-types.ts';
import type { Original } from './refunds.ts';
import type { PlannedTxn, TxnRef } from './types.ts';

export const PAIR_WINDOW_DAYS = 3;
const DESCRIPTION_MAX = 200;
export const role = (r: Extract<PlaceRef, { by: 'role' }>['role']): PlaceRef => ({ by: 'role', role: r });

export interface RowState {
  input: ImportPlanInput;
  created: PlannedTxn[];
  links: PlannedLink[];
  pairings: PlannedPairing[];
  usedClearing: Set<string>;
  /** Refund originals seen so far in this file (matched or created rows), plus recent ones. */
  originals: Original[];
  /** Settlements already planned per person in this file (so two credits don't both settle the same debt). */
  /** How this file has changed what each person owes me so far (+ they owe more), by person place id. */
  personDelta: Map<string, number>;
  counts: ImportCounts;
}

export function cleanDescription(text: string): string {
  const collapsed = text.trim().replaceAll(/\s+/gu, ' ');
  return (collapsed.length === 0 ? '(no description)' : collapsed).slice(0, DESCRIPTION_MAX);
}

export function rowMerchant(cls: RowClass | undefined): string | null {
  if (cls?.kind === 'card_purchase' || cls?.kind === 'reversal' || cls?.kind === 'wallet') {
    return cls.merchant;
  }
  return null;
}

export function rowPurchaseDate(row: StatementRow): string {
  return row.valueDate === null ? row.txnDate : minDate(row.valueDate, row.txnDate);
}

export function rowMeta(row: StatementRow, merchant: string | null, confidence: number): DraftMeta {
  return {
    state: 'confirmed',
    source: 'statement',
    purchaseDate: rowPurchaseDate(row),
    postedDate: row.txnDate,
    description: cleanDescription(row.description),
    merchant,
    confidence,
  };
}

export function leg(state: RowState, row: StatementRow): MoneyLeg {
  return { place: byId(state.input.place.id), statementRowSeq: row.seq };
}

export function facts(
  state: RowState,
  row: StatementRow,
  merchant: string | null,
  counterparty: string | null = null,
): MovementFacts {
  const name =
    merchant ?? counterparty ?? (stripVolatile(row.description) || normalizePattern(row.description));
  return {
    amount: { minor: Math.abs(row.amount), currency: state.input.place.currency },
    direction: row.amount < 0 ? 'out' : 'in',
    date: rowPurchaseDate(row),
    counterparty: name.length > 0 ? name : null,
    preposition: merchant === null ? 'to' : 'at',
    placeName: state.input.place.name,
  };
}

/** What a person owes me now: the ledger balance plus this file's effect so far. */
export function owedNow(state: RowState, personId: string): number {
  const person = state.input.context.people.find((p) => p.id === personId);
  return (person?.owedMinor ?? 0) + (state.personDelta.get(personId) ?? 0);
}

/** The question option pool with what each person owes now (this file's earlier rows included). */
export function poolNow(state: RowState): OptionPool {
  const { pool } = state.input.context;
  return { ...pool, people: pool.people.map((p) => withOwed(p, owedNow(state, p.id))) };
}

function withOwed<T extends { owesMeMinor?: number }>(person: T, owesMeMinor: number): T {
  return { ...person, owesMeMinor };
}

/** Records that this file moved what a person owes me (+ they owe more). */
export function addPersonDelta(state: RowState, personId: string, delta: number): void {
  state.personDelta.set(personId, (state.personDelta.get(personId) ?? 0) + delta);
}

export function push(state: RowState, txn: PlannedTxn): TxnRef {
  const people = new Set(state.input.context.people.map((p) => p.id));
  for (const line of txn.draft.lines) {
    if (line.place.by === 'id' && people.has(line.place.accountId)) {
      state.personDelta.set(
        line.place.accountId,
        (state.personDelta.get(line.place.accountId) ?? 0) + line.amount,
      );
    }
  }
  state.created.push(txn);
  state.counts.created += 1;
  state.counts.questionsRaised += txn.questions.length;
  return { kind: 'new', index: state.created.length - 1 };
}

export function plain(draft: TxnDraft, row: StatementRow, extra: Partial<PlannedTxn> = {}): PlannedTxn {
  return { draft, rowSeq: row.seq, questions: [], appliedRuleIds: [], templateId: null, ...extra };
}

export function simple(
  state: RowState,
  row: StatementRow,
  opts: { kind: TxnKind; counter: Counter; merchant: string | null; confidence: number },
): TxnDraft {
  return movement({
    meta: rowMeta(row, opts.merchant, opts.confidence),
    kind: opts.kind,
    leg: leg(state, row),
    signedAmount: row.amount,
    currency: state.input.place.currency,
    counter: opts.counter,
  });
}

export function classifySubject(
  state: RowState,
  row: StatementRow,
  merchant: string | null,
): ClassifySubject {
  return {
    accountId: state.input.place.id,
    direction: row.amount < 0 ? ('debit' as const) : ('credit' as const),
    amountMinor: Math.abs(row.amount),
    merchant,
    description: row.description,
  };
}

export function walletPlace(state: RowState, wallet: string): PlaceRef {
  const id = state.input.wallets.get(textKey(wallet));
  if (id === undefined) throw new Error(`wallet place for ${wallet} was not resolved`);
  return byId(id);
}
