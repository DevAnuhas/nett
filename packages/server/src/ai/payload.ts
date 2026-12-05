/**
 * What the explanation call sends (docs/ai.md §4.2, contracts-ai-model.ts ExplanationRequest): the
 * request, built from facts the use-case loaded, with request-local refs in place of every id. The
 * refs map back on the server only, and a ref the request did not send resolves to nothing. Pure.
 *
 * Exactly the request's fields leave Nett. Descriptors, names and facts are scrubbed (scrub.ts), and
 * the owner's own name is taken out of every descriptor (best effort: whole words of 3+ letters);
 * the person's words and their answers travel as written (they are theirs, and the disclosure says
 * so). The window and the facts are cut to EXPLAIN_SETTINGS here as well as in the query, so no
 * caller can send more.
 */
import type { Currency, Minor } from '@nett/core/types.ts';
import type { ExplanationRequest, ModelCategory, ModelPayment } from '../contracts-ai-model.ts';
import { toModelAmount } from './amounts.ts';
import { EXPLAIN_SETTINGS } from './config.ts';
import { nameTokens, scrubDescriptor, scrubText, withoutName } from './scrub.ts';

/** A place's name is at most 80 characters (accounts.name); a fact at most 280 (memory_facts.fact). */
const MAX_NAME = 80;
const MAX_FACT = 280;

/** A payment as loaded: its id, what the bank wrote, its signed amount on the money side, its day. */
export interface PaymentFacts {
  transactionId: string;
  descriptor: string;
  amountMinor: Minor;
  date: string;
}

export interface NamedId {
  id: string;
  name: string;
}

export interface PayloadInput {
  words: string;
  followUps: readonly { question: string; answer: string }[];
  currency: Currency;
  payment: PaymentFacts;
  /** Nearest first, already within the window's rules (the query's job); cut to its size here. */
  candidates: readonly PaymentFacts[];
  people: readonly NamedId[];
  categories: readonly NamedId[];
  /** Plain-words facts, newest first (never a person's original words). */
  facts: readonly string[];
  /**
   * The owner's own display name, never sent: its words are scrubbed from every descriptor (a bank
   * can print the account holder's name in a transfer's description).
   */
  ownerName: string | null;
}

/** The refs a request sent, each to its id. The only way back from a model's answer to the ledger. */
export interface RequestRefs {
  payment: { ref: string; transactionId: string };
  candidates: ReadonlyMap<string, string>;
  people: ReadonlyMap<string, string>;
  categories: ReadonlyMap<string, string>;
}

/** The payment's ref: candidates follow it as t2, t3, … */
export const PAYMENT_REF = 't1';

function modelPayment(
  ref: string,
  facts: PaymentFacts,
  sent: { currency: Currency; nameTokens: readonly string[] },
): ModelPayment {
  return {
    ref,
    descriptor: withoutName(scrubDescriptor(facts.descriptor), sent.nameTokens),
    amount: toModelAmount(facts.amountMinor, sent.currency),
    date: facts.date,
  };
}

function refsFor<T>(items: readonly T[], prefix: string, start = 1): { ref: string; item: T }[] {
  return items.map((item, i) => ({ ref: `${prefix}${i + start}`, item }));
}

/** The request and its refs. Every id stays here; only refs go out. */
export function buildExplanationRequest(input: PayloadInput): {
  request: ExplanationRequest;
  refs: RequestRefs;
} {
  const candidates = refsFor(input.candidates.slice(0, EXPLAIN_SETTINGS.windowMax), 't', 2);
  const people = refsFor(input.people, 'p');
  const categories = refsFor(input.categories, 'c');
  const sent = { currency: input.currency, nameTokens: nameTokens(input.ownerName) };
  const request: ExplanationRequest = {
    explanation: input.words,
    followUps: input.followUps.map((f) => ({ question: f.question, answer: f.answer })),
    payment: modelPayment(PAYMENT_REF, input.payment, sent),
    candidates: candidates.map(({ ref, item }) => modelPayment(ref, item, sent)),
    people: people.map(({ ref, item }) => ({ ref, name: scrubText(item.name, MAX_NAME) })),
    categories: categories.map(({ ref, item }): ModelCategory => ({
      ref,
      name: scrubText(item.name, MAX_NAME),
      description: null,
    })),
    facts: input.facts.slice(0, EXPLAIN_SETTINGS.maxFacts).map((f) => scrubText(f, MAX_FACT)),
    country: 'LK',
    currency: input.currency,
  };
  const refs: RequestRefs = {
    payment: { ref: PAYMENT_REF, transactionId: input.payment.transactionId },
    candidates: new Map(candidates.map(({ ref, item }) => [ref, item.transactionId])),
    people: new Map(people.map(({ ref, item }) => [ref, item.id])),
    categories: new Map(categories.map(({ ref, item }) => [ref, item.id])),
  };
  return { request, refs };
}

/** The id a ref names among those sent, or null: a ref the request never sent maps to nothing. */
export function idOfRef(sent: ReadonlyMap<string, string>, ref: string): string | null {
  return sent.get(ref) ?? null;
}
