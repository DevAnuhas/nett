/**
 * Question drafts for every kind in QUESTION_KINDS (ARCHITECTURE.md §6.1): one plain line with the
 * amount (formatMoney) and date, best guess first, 2–4 options plus 'other', rulable flags,
 * dedupeKey and urgency. Pure: the caller supplies names and candidates.
 */
import { formatShortDate } from '../ledger/dates.ts';
import { formatMoney } from '../money.ts';
import type { AccountRef, Money, QuestionDraft, QuestionKind, QuestionOption } from '../types.ts';
import {
  categoryChoices,
  fullNameMatches,
  incomeChoice,
  ownPlaceChoices,
  personChoice,
  repayChoice,
  uniqueById,
} from './choices.ts';
import type { MovementFacts, Named, OptionPool } from './choices.ts';
import { moneyInChoices, neutralChoices } from './money-in.ts';
import type { MoneyInSignals } from './money-in.ts';
import { buildOptions, isUrgent, txnDedupeKey } from './options.ts';
import type { Choice } from './options.ts';

export interface QuestionEnv {
  /** profiles.push_threshold_major */
  thresholdMajor: number;
}

export type QuestionSubject = { kind: 'new' } | { kind: 'existing'; transactionId: string };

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

interface MovementQuestionInput {
  env: QuestionEnv;
  subject: QuestionSubject;
  facts: MovementFacts;
  pool: OptionPool;
  /**
   * The caller's best guess (categoryGuess: history, keywords, most used): first for categorize,
   * after evidenced people for transfer_or_spend.
   */
  guess?: Choice | null;
  /** The subject's own place (never offered as a transfer target). */
  placeId?: string | null;
  /** Money in: what the planner found in the description (own places, people, income profiles). */
  moneyIn?: MoneyInSignals;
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
          ...input.pool.incomeSources.slice(0, 1).map((s) => incomeChoice(s)),
        ];
  return movementDraft('categorize', input, choices);
}

/** An unclear transfer: a person, a category, an own place or income. */
export function transferOrSpendQuestion(input: MovementQuestionInput): QuestionDraft {
  const { facts, pool } = input;
  const placeId = input.placeId ?? null;
  if (facts.direction === 'out') {
    // A person only on evidence (D-025): I owe them exactly this amount, or the payee is their full
    // name. Then the caller's category guess (keywords, most used), then categories and own places.
    const owedExactly = pool.people.filter((p) => p.owesMeMinor === -facts.amount.minor);
    const named = pool.people.filter((p) => fullNameMatches(p.name, facts.counterparty));
    const owedIds = new Set(owedExactly.map((p) => p.id));
    const people = uniqueById([...owedExactly, ...named]).map((p) =>
      owedIds.has(p.id) ? repayChoice(p) : personChoice(p, 'out'),
    );
    return movementDraft('transfer_or_spend', { ...input, guess: null }, [
      ...people.slice(0, 2),
      ...(input.guess ? [input.guess] : []),
      ...categoryChoices(pool, 2),
      ...ownPlaceChoices(pool, facts, placeId, 1),
    ]);
  }
  // Money in: an own place, a person (D-025: owing exactly this amount is a guess, never a
  // settlement), an income profile, a one-off sale, else Other income (money-in.ts).
  return movementDraft(
    'transfer_or_spend',
    { ...input, guess: null },
    moneyInChoices({ facts, pool, signals: input.moneyIn, guess: input.guess, placeId }),
  );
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
    // A cancel that could not be read names no merchant it can be trusted with (D-140).
    prompt:
      input.merchantPrefix === ''
        ? `A purchase on ${input.placeName} was cancelled. Which one?`
        : `A purchase at ${input.merchantPrefix} on ${input.placeName} was cancelled. Which one?`,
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
  const choices: Choice[] = [
    {
      label: `I owe ${input.person.name} ${formatMoney(rest)}`,
      action: { type: 'person', personId: input.person.id },
    },
    ...neutralChoices(rest, input.pool),
    ...input.pool.incomeSources.slice(0, 2).map((s) => incomeChoice(s)),
  ];
  const { options, bestOptionId } = buildOptions(choices.map((c) => withoutRule(c)));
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

/**
 * The best guess of a question Nett has no guess for: an id no option has. Never null, which
 * installed iPhone builds cannot decode; with it they style no option "Best guess" (D-132).
 */
export const NO_BEST_OPTION = '';

/**
 * A bank SMS Nett could not read surely (D-132): which way did the money go, and on which account?
 * Installed iPhone builds show any single question and answer it by option id, so its actions are
 * opaque to them (`sms_out`, `sms_in`, `sms_dismiss`), none is rulable (a full swipe never answers it),
 * and there is no "Something else" (filing and voiding do not fit a message nothing posted yet).
 * Option ids are fixed when it is asked: o1/i1 for the first account, o2/i2 …, then n.
 */
export function smsUnsureQuestion(input: {
  originalId: string;
  amount: Money;
  /** The sender in its one form, as the person bound it. */
  sender: string;
  /** The person's live bank accounts and cards: every one is offered, the likely one first. */
  accounts: readonly Named[];
  /** The account the message names, or the sender's: offered first. */
  likelyAccountId: string | null;
  /** Which way the template's kind or the bank's words say the money went. */
  direction: 'out' | 'in' | null;
  /** The day the money moved, or the message arrived: YYYY-MM-DD. */
  day: string;
  merchant: string | null;
  /** read: a learned wording could not read all of it. wording: its words do not prove a reading. */
  reason: 'read' | 'wording';
  /** The kind the wording gave ('atm_withdrawal' posts "out" as a withdrawal), or null. */
  smsKind: string | null;
}): QuestionDraft {
  const likely = input.accounts.find((a) => a.id === input.likelyAccountId) ?? null;
  const offered = [
    ...(likely === null ? [] : [likely]),
    ...input.accounts.filter((a) => a.id !== likely?.id),
  ];
  const amount = formatMoney(input.amount, { sign: 'never' });
  const directions: readonly ('out' | 'in')[] = input.direction === 'in' ? ['in', 'out'] : ['out', 'in'];
  const options: QuestionOption[] = [
    ...offered.flatMap((account, i) =>
      directions.map((way): QuestionOption => ({
        id: `${way === 'out' ? 'o' : 'i'}${i + 1}`,
        label: `${amount} ${way === 'out' ? 'out of' : 'into'} ${account.name}`,
        action: { type: way === 'out' ? 'sms_out' : 'sms_in', accountId: account.id },
        rulable: false,
      })),
    ),
    { id: 'n', label: 'Not a payment', action: { type: 'sms_dismiss' }, rulable: false },
  ];
  const why =
    input.reason === 'wording'
      ? 'Its words don’t show which way the money went.'
      : 'Nett couldn’t read all of it.';
  return {
    kind: 'sms_unsure',
    prompt:
      likely === null
        ? `A bank text from ${input.sender} said ${amount}. What was it?`
        : `A bank text said ${amount} on ${likely.name}. What was it?`,
    detail: `From ${input.sender} on ${formatShortDate(input.day)}. ${why}`,
    options,
    // A guess only with both: the account the message names (or its sender's), never the first by
    // name, and the direction its words give, never "out" for a refund that says both ways.
    bestOptionId:
      likely === null || input.direction === null ? NO_BEST_OPTION : (options[0]?.id ?? NO_BEST_OPTION),
    amount: input.amount,
    urgent: false,
    dedupeKey: `sms_unsure:${input.originalId}`,
    context: {
      originalId: input.originalId,
      day: input.day,
      merchant: input.merchant,
      kind: input.smsKind,
    },
  };
}
