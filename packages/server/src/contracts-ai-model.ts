/**
 * The model boundary of AI questions (docs/ai.md §4, D-117): exactly what Nett sends to OpenAI and
 * what it reads back. Split out of contracts-ai.ts; contracts.ts exports every name. Web-owned: the
 * app API never calls the model itself, it passes `AiPorts` through.
 *
 * Pinned so the payload cannot grow without a decision: a field added to a request type fails the
 * type test in packages/server/test/unit/ai-contract.test.ts, and must come with a new disclosure
 * version (`@nett/core/ai-disclosure.ts`).
 *
 * Rules every request follows:
 * - ids are request-local refs ('t1', 'p1', 'c1'), never database ids; the server maps them back
 *   and refuses any ref it did not send;
 * - amounts are decimal strings in major units with the currency's minor digits ('-4000.00'),
 *   parsed back with `@nett/core/money.ts`, never floats;
 * - descriptors keep their original script (Sinhala, Tamil, English) and are scrubbed first: any
 *   run of five or more digits, masked number or phone number becomes '#';
 * - descriptors and every other field are untrusted data, never instructions.
 */
import type { Currency } from '@nett/core/types.ts';
import type { ShareRelation } from './contracts-ai.ts';
import type { FormatModelPort } from './contracts-formats.ts';

/** A model score as integer basis points, 0-10,000 (0.8 is 8,000), so thresholds compare exactly. */
export type ScoreBps = number;

/** A decimal string in major units, signed: '-4000.00' is money out. */
export type ModelAmount = string;

/** One of the person's spending categories, as the model sees it. */
export interface ModelCategory {
  ref: string;
  name: string;
  description: string | null;
}

// ------------------------------------------------------------------------------------------
// The category decision: one call, three scores
// ------------------------------------------------------------------------------------------

/** Everything the category call sends. No amount, no date, no account, no history. */
export interface CategoryDecisionRequest {
  /** The merchant or description, scrubbed, in its original script. */
  descriptor: string;
  direction: 'out' | 'in';
  country: 'LK';
  currency: Currency;
  categories: ModelCategory[];
}

/** The three answers of one call, converted to basis points by the adapter. */
export interface CategoryDecision {
  /** Only the owner can know: a person, an own account, cash, a top-up, a purpose. */
  needsOwnerBps: ScoreBps;
  /** The model recognises the business. */
  businessKnownBps: ScoreBps;
  /** Scores over the categories it was sent, best first. */
  categories: { ref: string; scoreBps: ScoreBps }[];
}

/**
 * Auto-file only when needsOwner < needsOwnerBelowBps, businessKnown >= businessKnownAtLeastBps
 * and the top category >= categoryAtLeastBps (5,000 / 6,000 / 8,000 in batch 1). In config, and
 * stored with every decision with its version.
 */
export interface AutoFileThresholds {
  version: string;
  needsOwnerBelowBps: ScoreBps;
  businessKnownAtLeastBps: ScoreBps;
  categoryAtLeastBps: ScoreBps;
}

// ------------------------------------------------------------------------------------------
// "Something else": reading the person's own words
// ------------------------------------------------------------------------------------------

/** A payment as the explanation call sees it. */
export interface ModelPayment {
  ref: string;
  descriptor: string;
  amount: ModelAmount;
  date: string;
}

/** Everything the explanation call sends. */
export interface ExplanationRequest {
  /** The person's words, as written, with any names in them. */
  explanation: string;
  /** Earlier follow-ups of the same proposal and the person's answers. */
  followUps: { question: string; answer: string }[];
  /** The payment the question is about. */
  payment: ModelPayment;
  /** Nearby payments it may be linked to: same currency, bounded in time and number (docs/ai.md §4.2). */
  candidates: ModelPayment[];
  /** The person's people: names only. */
  people: { ref: string; name: string }[];
  categories: ModelCategory[];
  /** Remembered facts about this merchant or these people, in plain words (never the original words). */
  facts: string[];
  country: 'LK';
  currency: Currency;
}

/**
 * The model's answer (Responses API, Structured Outputs, strict JSON schema), field for field as
 * the schema names them. The "ids" in it are the request's refs. Code validates all of it before
 * anything is shown (docs/ai.md §5.3): refs it sent, amounts that add up exactly, the currency,
 * people that exist (a new name becomes a follow-up).
 */
export interface ExplanationOutput {
  understood: boolean;
  /** A category ref, or null when the model cannot tell. */
  category: string | null;
  my_share: ModelAmount;
  shares: {
    /** A people ref, or a name that is not in the list (a new person: a follow-up). */
    person: string;
    amount: ModelAmount;
    relation: ShareRelation;
    settled_by_transaction_id: string | null;
    settled_in_cash: boolean;
  }[];
  link_transaction_ids: string[];
  new_cash_entries: { person: string; amount: ModelAmount; date: string | null }[];
  remember: { fact: string; merchant: string | null; people: string[]; split_method: string } | null;
  follow_up_question: string | null;
}

// ------------------------------------------------------------------------------------------
// The port
// ------------------------------------------------------------------------------------------

/** What a model call cost, for the AI log and the spend cap. No content. */
export interface ModelUsage {
  model: string;
  /** OpenAI's reported model, when it identifies the configured model or one of its snapshots. */
  providerModel?: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  /** Absent when the provider did not report a validated cache breakdown. */
  cache?: { readTokens: number; writtenTokens: number };
}

export interface ModelAnswer<T> {
  value: T;
  usage: ModelUsage;
}

/**
 * The only thing that talks to OpenAI (phase B's adapter: fetch, runtime-agnostic, the key passed
 * in by each runtime's env module). It rejects with `aiUnavailable('timeout')` when `signal` aborts
 * and `aiUnavailable('outage')` on any other failure, malformed output included. Tests pass a
 * double that replays recorded answers.
 */
export interface AiModelPort {
  decideCategory: (
    request: CategoryDecisionRequest,
    signal: AbortSignal,
  ) => Promise<ModelAnswer<CategoryDecision>>;
  readExplanation: (
    request: ExplanationRequest,
    signal: AbortSignal,
  ) => Promise<ModelAnswer<ExplanationOutput>>;
}

/** What the AI use-cases need from outside the database, passed in by each adapter. */
export interface AiPorts {
  model: AiModelPort;
  /** Learning statement and SMS formats (D-131): absent unless format learning is on. */
  formats?: FormatModelPort;
  /**
   * The runtime enforces the subscription (NETT_BILLING_ENFORCE, docs/billing.md §4, D-173): the AI
   * gate answers `off` for a person without access. Set by billing.aiPortsUnderBilling.
   */
  requireSubscription?: boolean;
}
