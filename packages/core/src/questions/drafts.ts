/**
 * Question drafts for every kind in QUESTION_KINDS (ARCHITECTURE.md §6.1): one plain line with the
 * amount (formatMoney) and date, best guess first, 2–4 options plus 'other', rulable flags,
 * dedupeKey and urgency. Pure: the caller supplies names and candidates.
 */
import { formatShortDate } from '../ledger/dates.ts';
import { formatMoney } from '../money.ts';
import type { AccountKind, AccountRef, Money, QuestionDraft, QuestionKind } from '../types.ts';
import { buildOptions, isUrgent, txnDedupeKey } from './options.ts';
import type { Choice } from './options.ts';

export interface QuestionEnv {
  /** profiles.push_threshold_major */
  thresholdMajor: number;
}

export interface Named {
  id: string;
  name: string;
}

/** Places the options can point at, each list ranked best first. */
export interface OptionPool {
  /** Spending categories, most used first. */
  categories: readonly Named[];
  /** People, with how much they owe me (+) in the subject's currency when known. */
  people: readonly (Named & { owesMeMinor?: number })[];
  /** Own money places (bank, card, cash, wallet). */
  ownPlaces: readonly (Named & { kind: AccountKind })[];
  /** Income sources, salary first. */
  incomeSources: readonly Named[];
}

export type QuestionSubject = { kind: 'new' } | { kind: 'existing'; transactionId: string };

/** The money movement a question is about. */
export interface MovementFacts {
  /** Positive amount. */
  amount: Money;
  direction: 'out' | 'in';
  date: string;
  /** Merchant or payee/payer name as printed, if any. */
  counterparty: string | null;
  /** 'at' for merchants ('at SAMPLE CAFE'), 'to' for people/payees ('to K PERERA'). */
  preposition?: 'at' | 'to';
  /** Name of the bank/card/cash place. */
  placeName?: string | null;
}

function hasText(value: string | null | undefined): value is string {
  return value !== null && value !== undefined && value.length > 0;
}

/** 'Rs 15,000.00 to K PERERA on 3 Nov', 'Rs 5,000.00 into ComBank on 21 Nov'. */
export function movementLine(f: MovementFacts): string {
  const money = formatMoney({ minor: Math.abs(f.amount.minor), currency: f.amount.currency });
  const on = `on ${formatShortDate(f.date)}`;
  if (f.direction === 'out') {
    if (f.counterparty !== null) return `${money} ${f.preposition ?? 'at'} ${f.counterparty} ${on}`;
    return hasText(f.placeName) ? `${money} out of ${f.placeName} ${on}` : `${money} spent ${on}`;
  }
  if (f.counterparty !== null) return `${money} from ${f.counterparty} ${on}`;
  return hasText(f.placeName) ? `${money} into ${f.placeName} ${on}` : `${money} received ${on}`;
}

function dedupe(subject: QuestionSubject, kind: QuestionKind): string {
  return txnDedupeKey(subject.kind === 'existing' ? subject.transactionId : null, kind);
}

function draftSubject(subject: QuestionSubject): QuestionDraft['subject'] {
  return subject.kind === 'existing'
    ? { kind: 'existing', transactionId: subject.transactionId }
    : { kind: 'new' };
}

function categoryChoices(pool: OptionPool, n: number): Choice[] {
  return pool.categories
    .slice(0, n)
    .map((c) => ({ label: c.name, action: { type: 'categorize', categoryId: c.id } }));
}

function ownPlaceChoices(
  pool: OptionPool,
  f: MovementFacts,
  excludePlaceId: string | null,
  n: number,
): Choice[] {
  return pool.ownPlaces
    .filter((p) => p.id !== excludePlaceId)
    .slice(0, n)
    .map((p) => ({
      label: f.direction === 'out' ? `Transfer to ${p.name}` : `Transfer from ${p.name}`,
      action: { type: 'transfer', toAccountId: p.id },
    }));
}

function personChoice(person: Named, direction: MovementFacts['direction']): Choice {
  return {
    label: direction === 'out' ? `${person.name} owes me` : `${person.name} paid me back`,
    action: { type: 'person', personId: person.id },
  };
}

function nameMatches(person: string, counterparty: string | null): boolean {
  if (counterparty === null) return false;
  const tokens = new Set(
    counterparty
      .toUpperCase()
      .split(/[^\p{L}]+/u)
      .filter((t) => t.length >= 3),
  );
  return person
    .toUpperCase()
    .split(/[^\p{L}]+/u)
    .some((t) => t.length >= 3 && tokens.has(t));
}

interface MovementQuestionInput {
  env: QuestionEnv;
  subject: QuestionSubject;
  facts: MovementFacts;
  pool: OptionPool;
  /** Best guess, shown first (e.g. a weak history signal). */
  guess?: Choice | null;
  /** The subject's own place (never offered as a transfer target). */
  placeId?: string | null;
  context?: Record<string, unknown>;
}

/** The same choice, never offered as a rule. */
function withoutRule(choice: Choice): Choice {
  return { ...choice, rulable: false };
}

/**
 * A movement with no named counterparty (an SMS credit says only "DIGITAL BANKING DIVISION") gives a
 * rule nothing to match on: its answers file this transaction only, never a rule.
 */
function movementDraft(kind: QuestionKind, input: MovementQuestionInput, choices: Choice[]): QuestionDraft {
  const all = input.guess ? [input.guess, ...choices] : choices;
  const named = input.facts.counterparty !== null;
  const { options, bestOptionId } = buildOptions(named ? all : all.map((c) => withoutRule(c)));
  return {
    kind,
    prompt: `${movementLine(input.facts)}. What was it?`,
    options,
    bestOptionId,
    subject: draftSubject(input.subject),
    amount: input.facts.amount,
    urgent: isUrgent(kind, input.facts.amount, input.env.thresholdMajor),
    dedupeKey: dedupe(input.subject, kind),
    context: {
      direction: input.facts.direction,
      counterparty: input.facts.counterparty,
      ...input.context,
    },
  };
}

/** What was this spend (or this money in)? Categories first; money in also offers income. */
export function categorizeQuestion(input: MovementQuestionInput): QuestionDraft {
  const choices =
    input.facts.direction === 'out'
      ? categoryChoices(input.pool, 3)
      : [
          ...categoryChoices(input.pool, 2),
          ...input.pool.incomeSources
            .slice(0, 1)
            .map((s): Choice => ({ label: s.name, action: { type: 'income', incomeAccountId: s.id } })),
        ];
  return movementDraft('categorize', input, choices);
}

/** An unclear transfer: a person, a category, an own place or income. */
export function transferOrSpendQuestion(input: MovementQuestionInput): QuestionDraft {
  const { facts, pool } = input;
  const named = pool.people.filter((p) => nameMatches(p.name, facts.counterparty));
  const placeId = input.placeId ?? null;
  if (facts.direction === 'out') {
    return movementDraft('transfer_or_spend', input, [
      ...named.slice(0, 1).map((p) => personChoice(p, 'out')),
      ...categoryChoices(pool, 2),
      ...ownPlaceChoices(pool, facts, placeId, 1),
    ]);
  }
  // D-025: a person who owes exactly this amount is the best guess (both, when two tie), never settled
  // automatically; then a person the payer name matches, then anyone who owes at least this much.
  const exact = pool.people.filter((p) => p.owesMeMinor === facts.amount.minor);
  const owing = pool.people.filter((p) => (p.owesMeMinor ?? 0) >= facts.amount.minor);
  const people = [...new Map([...exact, ...named, ...owing].map((p) => [p.id, p])).values()];
  return movementDraft('transfer_or_spend', input, [
    ...people.slice(0, Math.max(1, Math.min(exact.length, 2))).map((p) => personChoice(p, 'in')),
    ...pool.incomeSources
      .slice(0, 2)
      .map((s): Choice => ({ label: s.name, action: { type: 'income', incomeAccountId: s.id } })),
    ...ownPlaceChoices(pool, facts, placeId, 1),
  ]);
}

export interface CancelCandidate {
  transactionId: string;
  amount: Money;
  merchant: string;
  date: string;
}

/** A cancellation SMS matched no (or several) open authorisations. */
export function cancelAmbiguousQuestion(input: {
  env: QuestionEnv;
  merchantPrefix: string;
  placeName: string;
  candidates: readonly CancelCandidate[];
  eventId: string;
}): QuestionDraft {
  const choices: Choice[] = [
    ...input.candidates.slice(0, 3).map((c): Choice => ({
      label: `${formatMoney(c.amount)} at ${c.merchant}, ${formatShortDate(c.date)}`,
      action: { type: 'void_transaction', transactionId: c.transactionId },
    })),
    { label: 'None of these', action: { type: 'keep' } },
  ];
  const { options, bestOptionId } = buildOptions(choices);
  return {
    kind: 'cancel_ambiguous',
    prompt: `A purchase at ${input.merchantPrefix} on ${input.placeName} was cancelled. Which one?`,
    options,
    bestOptionId,
    urgent: isUrgent('cancel_ambiguous', null, input.env.thresholdMajor),
    dedupeKey: `event:${input.eventId}:cancel_ambiguous`,
    context: {
      eventId: input.eventId,
      merchantPrefix: input.merchantPrefix,
      candidateIds: input.candidates.map((c) => c.transactionId),
    },
  };
}

/** A folded ATM fee remainder this bank has not been seen to use: fee or cash? Asked once per bank + remainder. */
export function feePatternQuestion(input: {
  env: QuestionEnv;
  subject: QuestionSubject;
  bankCode: string;
  placeName: string;
  amount: Money;
  remainderMinor: number;
  date: string;
}): QuestionDraft {
  const fee = formatMoney({ minor: input.remainderMinor, currency: input.amount.currency });
  const { options, bestOptionId } = buildOptions([
    { label: `Yes, ${fee} was a fee`, action: { type: 'fee_split', feeMinor: input.remainderMinor } },
    { label: 'No, it was all cash', action: { type: 'no_fee' } },
  ]);
  return {
    kind: 'fee_pattern',
    prompt: `${formatMoney(input.amount)} from an ATM on ${formatShortDate(input.date)} (${input.placeName}). Was ${fee} of it a fee?`,
    options,
    bestOptionId,
    subject: draftSubject(input.subject),
    amount: input.amount,
    urgent: isUrgent('fee_pattern', null, input.env.thresholdMajor),
    dedupeKey: `fee_pattern:${input.bankCode}:atm_folded:${input.remainderMinor}`,
    context: { bankCode: input.bankCode, kind: 'atm_folded', remainderMinor: input.remainderMinor },
  };
}

/** An estimate that never appeared on the statement covering its date. */
export function neverPostedQuestion(input: {
  env: QuestionEnv;
  transactionId: string;
  facts: MovementFacts;
  placeName: string;
  /** A statement row that is probably the same purchase (different amount). */
  probableRow?: { transactionId: string; amount: Money; date: string } | null;
}): QuestionDraft {
  const choices: Choice[] = [
    { label: 'It was cancelled', action: { type: 'void', reason: 'cancelled' } },
    { label: "It's still pending", action: { type: 'keep' } },
  ];
  if (input.probableRow) {
    choices.splice(0, 0, {
      label: `It's the ${formatMoney(input.probableRow.amount)} row on ${formatShortDate(input.probableRow.date)}`,
      action: { type: 'void', reason: 'duplicate' },
    });
  }
  const { options, bestOptionId } = buildOptions(choices);
  return {
    kind: 'never_posted',
    prompt: `${movementLine(input.facts)} never showed up on the ${input.placeName} statement. What happened?`,
    options,
    bestOptionId,
    subject: { kind: 'existing', transactionId: input.transactionId },
    amount: input.facts.amount,
    urgent: isUrgent('never_posted', input.facts.amount, input.env.thresholdMajor),
    dedupeKey: txnDedupeKey(input.transactionId, 'never_posted'),
    context: input.probableRow ? { duplicateOfTransactionId: input.probableRow.transactionId } : {},
  };
}

function refLabel(ref: AccountRef): string {
  if (ref.kind === 'card_last4') return `card ending ${ref.value}`;
  if (ref.kind === 'account_suffix') return `account ending ${ref.value}`;
  return `account ending ${ref.value.slice(-4)}`;
}

/** An SMS names a card/account no place is linked to. */
export function routeAccountQuestion(input: {
  env: QuestionEnv;
  bankCode: string;
  bankName: string;
  ref: AccountRef;
  candidates: readonly Named[];
  originalId: string;
}): QuestionDraft {
  const newKind = input.ref.kind === 'card_last4' ? 'credit_card' : 'bank';
  const { options, bestOptionId } = buildOptions([
    ...input.candidates
      .slice(0, 3)
      .map((c): Choice => ({ label: c.name, action: { type: 'route_account', accountId: c.id } })),
    {
      label: newKind === 'credit_card' ? 'A new card' : 'A new account',
      action: { type: 'new_account', kind: newKind, bankCode: input.bankCode },
    },
  ]);
  return {
    kind: 'route_account',
    prompt: `A ${input.bankName} SMS mentions your ${refLabel(input.ref)}. Which account is it?`,
    options,
    bestOptionId,
    urgent: isUrgent('route_account', null, input.env.thresholdMajor),
    dedupeKey: `route:${input.bankCode}:${input.ref.kind}:${input.ref.value}`,
    context: { bankCode: input.bankCode, ref: input.ref, originalIds: [input.originalId] },
  };
}

/** The statement amount differs from the estimate (non-FX). The statement amount is already applied. */
export function amountMismatchQuestion(input: {
  env: QuestionEnv;
  transactionId: string;
  counterparty: string;
  date: string;
  statementAmount: Money;
  estimateAmount: Money;
}): QuestionDraft {
  const { options, bestOptionId } = buildOptions([
    {
      label: `Yes, ${formatMoney(input.statementAmount)} is right`,
      action: { type: 'accept_statement_amount' },
    },
  ]);
  return {
    kind: 'amount_mismatch',
    prompt: `${input.counterparty} on ${formatShortDate(input.date)}: the statement says ${formatMoney(input.statementAmount)}, the estimate was ${formatMoney(input.estimateAmount)}. Is that the same purchase?`,
    options,
    bestOptionId,
    subject: { kind: 'existing', transactionId: input.transactionId },
    amount: input.statementAmount,
    urgent: isUrgent('amount_mismatch', input.statementAmount, input.env.thresholdMajor),
    dedupeKey: txnDedupeKey(input.transactionId, 'amount_mismatch'),
    context: { estimateMinor: input.estimateAmount.minor },
  };
}

/** Weekly 'How much cash do you have?'. */
export function cashCountQuestion(input: {
  env: QuestionEnv;
  expected: Money;
  accountId: string;
  weekKey: string;
}): QuestionDraft {
  const { options, bestOptionId } = buildOptions([
    { label: 'Count it', hint: 'Enter what is in your wallet', action: { type: 'cash_count' } },
    { label: 'Skip this week', action: { type: 'keep' } },
  ]);
  return {
    kind: 'cash_count',
    prompt: 'How much cash do you have?',
    detail: `Nett expects ${formatMoney(input.expected)}.`,
    options,
    bestOptionId,
    amount: input.expected,
    urgent: false,
    dedupeKey: `cash_count:${input.weekKey}`,
    context: { accountId: input.accountId, expectedMinor: input.expected.minor, week: input.weekKey },
  };
}

/** A known person sent more than they owed; what was the rest? */
export function personOverpaidQuestion(input: {
  env: QuestionEnv;
  subject: QuestionSubject;
  person: Named;
  paid: Money;
  owed: Money;
  date: string;
  pool: OptionPool;
}): QuestionDraft {
  const rest: Money = { minor: input.paid.minor - input.owed.minor, currency: input.paid.currency };
  const { options, bestOptionId } = buildOptions([
    {
      label: `I owe ${input.person.name} ${formatMoney(rest)}`,
      action: { type: 'person', personId: input.person.id },
      rulable: false,
    },
    ...input.pool.incomeSources.slice(0, 2).map((s): Choice => ({
      label: s.name,
      action: { type: 'income', incomeAccountId: s.id },
      rulable: false,
    })),
  ]);
  return {
    kind: 'person_overpaid',
    prompt: `${input.person.name} sent ${formatMoney(input.paid)} on ${formatShortDate(input.date)} but owed you ${formatMoney(input.owed)}. What was the other ${formatMoney(rest)}?`,
    options,
    bestOptionId,
    subject: draftSubject(input.subject),
    amount: rest,
    urgent: isUrgent('person_overpaid', rest, input.env.thresholdMajor),
    dedupeKey: dedupe(input.subject, 'person_overpaid'),
    context: { personId: input.person.id, owedMinor: input.owed.minor, restMinor: rest.minor },
  };
}
