/** Transfer-like rows: own-transfer pairing, own places, people, income (§5.2 step 10, §5.5). */
import { personOverpaidQuestion, transferOrSpendQuestion } from '../questions/drafts.ts';
import { CONFIDENCE } from '../rules/classify.ts';
import { normalizePattern } from '../rules/text.ts';
import type { RowClass, StatementRow, TxnDraft } from '../types.ts';
import { byId, categoryGuess, incomeFor, moneyInSignals, ownPlaceNamedIn, personNamedIn } from './actions.ts';
import { windowDistance } from './matching.ts';
import {
  addPersonDelta,
  facts,
  owedNow,
  poolNow,
  PAIR_WINDOW_DAYS,
  plain,
  push,
  role,
  rowMeta,
  rowPurchaseDate,
  simple,
} from './row-context.ts';
import type { RowState } from './row-context.ts';
import { createUncategorised } from './row-purchases.ts';
import type { MatchClassification, PlannedMatch } from './import-types.ts';
import type { TxnRef } from './types.ts';

/** Step (e): a clearing line from another own place, same amount, within ±3 days. */
export function tryPair(state: RowState, row: StatementRow): boolean {
  const { place } = state.input;
  const candidates = state.input.clearing
    .filter(
      (c) =>
        !state.usedClearing.has(c.lineId) &&
        c.otherPlaceId !== place.id &&
        c.currency === place.currency &&
        c.amount === row.amount &&
        windowDistance(c.date, row, { from: -PAIR_WINDOW_DAYS, to: PAIR_WINDOW_DAYS }) !== null,
    )
    .toSorted(
      (a, b) =>
        (windowDistance(a.date, row, { from: -PAIR_WINDOW_DAYS, to: PAIR_WINDOW_DAYS }) ?? 0) -
          (windowDistance(b.date, row, { from: -PAIR_WINDOW_DAYS, to: PAIR_WINDOW_DAYS }) ?? 0) ||
        (a.date < b.date ? -1 : Number(a.date > b.date)) ||
        (a.lineId < b.lineId ? -1 : 1),
    );
  const [best] = candidates;
  if (!best) return false;
  state.usedClearing.add(best.lineId);
  state.pairings.push({
    rowSeq: row.seq,
    lineId: best.lineId,
    transactionId: best.transactionId,
    resolveQuestionIds: [...best.openQuestionIds],
    postedDate: row.txnDate,
  });
  state.counts.transfersPaired += 1;
  return true;
}

/**
 * Transfer-like rows (bare names, references): own place, person, income, else ask. Debits of an
 * unknown class fall back to Uncategorised + categorize (§5.2 step 8); the rest to Unidentified +
 * transfer_or_spend.
 */
export function createTransferLike(
  state: RowState,
  row: StatementRow,
  cls: RowClass,
  projectId: string | null,
): TxnRef {
  const { input } = state;
  const ctx = input.context;
  const own = ownPlaceNamedIn(row.description, ctx.ownPlaces, input.place.id);
  const person = personNamedIn(row.description, ctx.people);
  const base = { merchant: null, confidence: CONFIDENCE.ownPlaceAlias };
  if (row.amount > 0 && person) return createPersonCredit(state, row, person.id);
  if (row.amount < 0 && own) {
    return push(
      state,
      plain(
        simple(state, row, {
          ...base,
          kind: 'transfer',
          counter: { kind: 'place', place: role('in_transit') },
        }),
        row,
      ),
    );
  }
  if (row.amount < 0 && person) {
    return push(
      state,
      plain(
        simple(state, row, {
          ...base,
          kind: 'settlement',
          counter: { kind: 'place', place: byId(person.id) },
          confidence: CONFIDENCE.person,
        }),
        row,
      ),
    );
  }
  if (row.amount > 0) {
    const income = incomeFor(row.description, row.amount, ctx.incomeProfiles);
    if (income) {
      return push(
        state,
        plain(
          simple(state, row, {
            ...base,
            kind: 'income',
            counter: { kind: 'place', place: byId(income.accountId) },
            confidence: CONFIDENCE.income,
          }),
          row,
        ),
      );
    }
    if (own) {
      return push(
        state,
        plain(
          simple(state, row, {
            ...base,
            kind: 'transfer',
            counter: { kind: 'place', place: role('in_transit') },
          }),
          row,
        ),
      );
    }
  }
  if (row.amount < 0 && cls.kind !== 'transfer') return createUncategorised(state, row, cls, projectId);
  const draft = {
    ...simple(state, row, {
      kind: 'transfer',
      counter: { kind: 'place', place: role('unidentified') },
      merchant: null,
      confidence: CONFIDENCE.unknown,
    }),
    projectId,
  };
  const payee = cls.kind === 'transfer' ? normalizePattern(cls.counterparty) : null;
  const pool = poolNow(state);
  const question = transferOrSpendQuestion({
    env: ctx.env,
    subject: { kind: 'new' },
    facts: facts(state, row, null, payee),
    pool,
    placeId: input.place.id,
    ...(row.amount > 0
      ? {
          moneyIn: moneyInSignals(ctx, {
            description: row.description,
            amount: row.amount,
            date: row.txnDate,
            placeId: input.place.id,
          }),
        }
      : { guess: categoryGuess({ merchant: payee, history: undefined, pool, direction: 'debit' }) }),
  });
  return push(state, plain(draft, row, { questions: [{ draft: question }] }));
}

/** Money in from a known person: settle what they owe, ask about any rest (§5.5). */
function createPersonCredit(state: RowState, row: StatementRow, personId: string): TxnRef {
  const ctx = state.input.context;
  const person = ctx.people.find((p) => p.id === personId);
  if (!person) throw new Error('person not in context');
  const owed = Math.max(0, owedNow(state, personId));
  const meta = rowMeta(row, null, CONFIDENCE.person);
  if (owed >= row.amount) {
    return push(
      state,
      plain(
        simple(state, row, {
          kind: 'settlement',
          counter: { kind: 'place', place: byId(personId) },
          merchant: null,
          confidence: CONFIDENCE.person,
        }),
        row,
      ),
    );
  }
  const { currency } = state.input.place;
  const lines = [
    { place: byId(state.input.place.id), amount: row.amount, currency, statementRowSeq: row.seq },
    ...(owed > 0 ? [{ place: byId(personId), amount: -owed, currency }] : []),
    { place: role('unidentified'), amount: -(row.amount - owed), currency },
  ];
  const draft: TxnDraft = {
    ...meta,
    kind: 'settlement',
    confidence: meta.confidence ?? CONFIDENCE.person,
    lines,
  };
  const question = personOverpaidQuestion({
    env: ctx.env,
    subject: { kind: 'new' },
    person: { id: person.id, name: person.name },
    paid: { minor: row.amount, currency },
    owed: { minor: owed, currency },
    date: rowPurchaseDate(row),
    pool: ctx.pool,
  });
  return push(state, plain(draft, row, { questions: [{ draft: question }] }));
}

/**
 * A row that confirms a still-unclassified estimate and names a person by payee alias (§5.5, D-025):
 * money out goes to the person; money in settles what they owe now, and anything beyond that stays
 * on Unidentified with a person_overpaid question. Rows are walked in file order, so "now" includes
 * this file's earlier rows.
 */
export function settleMatchedByAlias(state: RowState, row: StatementRow, match: PlannedMatch): void {
  if (!match.unclassified || match.classification !== null) return;
  const ctx = state.input.context;
  const person = personNamedIn(row.description, ctx.people);
  if (!person) return;
  const asPerson: MatchClassification = {
    action: { type: 'person', personId: person.id },
    ruleId: null,
    appliedRuleIds: [],
    templateId: null,
    projectId: null,
    confidence: CONFIDENCE.person,
    classifiedVia: 'builtin',
  };
  if (row.amount < 0) {
    match.classification = asPerson;
    addPersonDelta(state, person.id, -row.amount);
    return;
  }
  const owed = Math.max(0, owedNow(state, person.id));
  if (owed >= row.amount) {
    match.classification = asPerson;
    addPersonDelta(state, person.id, -row.amount);
    return;
  }
  const { currency } = state.input.place;
  match.personCredit = {
    personId: person.id,
    settledMinor: owed,
    question: {
      draft: personOverpaidQuestion({
        env: ctx.env,
        subject: { kind: 'existing', transactionId: match.transactionId },
        person: { id: person.id, name: person.name },
        paid: { minor: row.amount, currency },
        owed: { minor: owed, currency },
        date: rowPurchaseDate(row),
        pool: ctx.pool,
      }),
    },
  };
  addPersonDelta(state, person.id, -owed);
  state.counts.questionsRaised += 1;
}
