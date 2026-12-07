/**
 * The AI policy (docs/ai.md §15, D-117, D-121): the proposals still open for the owner, each in this
 * one place as config, so the owner's answer is a one-line change. Nothing else hard-codes them.
 *
 * The cap's next-day re-enable is the one proposal kept in the database instead
 * (`nett.ai_settings.cap_reenables_next_day`, default true): the spend cap is decided atomically
 * there, and the admin panel (phase D) changes it at run time.
 */
import { AI_DISCLOSURE, AI_DISCLOSURE_VERSION } from '@nett/core/ai-disclosure.ts';

export interface AiPolicy {
  /** The disclosure version a consent must name for AI to run (`@nett/core/ai-disclosure.ts`). */
  readonly disclosureVersion: string;
  /** The draft disclosure cannot enable a live model, even if the runtime has a key. */
  readonly disclosureApproved: boolean;
  /**
   * Proposed: someone who signed up before AI (no consent recorded) runs AI only after the one-time
   * notice. False would let a person with no consent at all run AI; a consent to an older version
   * still waits for the new disclosure either way.
   */
  readonly existingPeopleNeedNotice: boolean;
  /** Interim (D-117): the demo workspace never runs AI. Remembered splits still pre-fill there. */
  readonly aiInDemo: boolean;
  /** Proposed: Explain and Answer calls a person may make in an hour (phase B2 enforces it). */
  readonly explainsPerHour: number;
  /** Proposed: days after Confirm before a proposal's words and model output are cleared (phase B2). */
  readonly wordsClearedAfterDays: number;
}

export const AI_POLICY: AiPolicy = {
  disclosureVersion: AI_DISCLOSURE_VERSION,
  disclosureApproved: AI_DISCLOSURE.approved,
  existingPeopleNeedNotice: true,
  aiInDemo: false,
  explainsPerHour: 30,
  wordsClearedAfterDays: 30,
};

/**
 * The explanation call (docs/ai.md §4.2, §5, D-122): what it sends and how long it waits. Not
 * owner decisions but design choices, each in this one place. A change to what is sent needs a new
 * disclosure version (`@nett/core/ai-disclosure.ts`); a change to the prompt or the model needs a new
 * `promptVersion`, so the AI log can tell the answers apart.
 */
export interface ExplainSettings {
  /** The model (D-117). */
  readonly model: string;
  /** Stored with every call (`ai_calls.prompt_version`); bump it with any prompt or schema change. */
  readonly promptVersion: string;
  /** How long the model may take (docs/ai.md §5.1: about 15 s; the endpoint's own limit is about 20 s). */
  readonly modelTimeoutMs: number;
  /** The most output tokens a call may spend: the schema's answer fits well inside it. */
  readonly maxOutputTokens: number;
  /** The candidate window (§4.2): days either side of the payment, and at most this many, nearest first. */
  readonly windowDays: number;
  readonly windowMax: number;
  /** Remembered facts sent as context (§4.2): at most this many, newest first. */
  readonly maxFacts: number;
  /** An Explain proposal expires this long after its last write (§6). */
  readonly proposalLifetimeMs: number;
  /** The person's words per call, after trimming (§10.2). */
  readonly maxWords: number;
  /** Answers one proposal may take before it must be explained again (bounds what is resent). */
  readonly maxAnswers: number;
}

export const EXPLAIN_SETTINGS: ExplainSettings = {
  model: 'gpt-6-luna',
  promptVersion: 'explain-1',
  modelTimeoutMs: 15_000,
  maxOutputTokens: 2000,
  windowDays: 14,
  windowMax: 30,
  maxFacts: 10,
  proposalLifetimeMs: 30 * 60 * 1000,
  maxWords: 1000,
  maxAnswers: 8,
};

/**
 * What a model call costs, per model, in micro-USD per million tokens, with the version the cost
 * is stored under (`ai_calls.price_version`), so spend stays comparable across price changes. The
 * cap is counted from these, so they round up, never down. Draft values until the owner checks them
 * against OpenAI's price list (docs/ai.md §15).
 */
export interface ModelPrices {
  readonly version: string;
  readonly verified: boolean;
  readonly perMillion: Readonly<Record<string, { input: number; output: number }>>;
}

export const MODEL_PRICES: ModelPrices = {
  version: 'draft-2026-12',
  verified: false,
  perMillion: {
    'gpt-6-luna': { input: 1_250_000, output: 10_000_000 },
  },
};
