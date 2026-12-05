/**
 * What Nett tells people about its AI (docs/ai.md §8, D-117), in one place for every app: the web's
 * sign-up, its one-time notice and Settings, the iPhone app (exported to NettKit the way the legal
 * links are), and the privacy page and MCP docs, which quote it. The person's consent records the
 * version they saw (`profiles.ai_consent_version`); AI runs only for the current version.
 *
 * DRAFT for the owner: every sentence is draft wording until approved. Change the version whenever
 * what is sent changes (a new field in contracts-ai-model.ts), so everyone sees the new text before
 * AI runs again; a wording fix that sends nothing new may keep it.
 *
 * Pure data: no imports, runtime-agnostic.
 */

export interface AiDisclosure {
  /** Recorded with the person's consent. */
  version: string;
  /** False until the owner approves the words. */
  approved: boolean;
  title: string;
  intro: string;
  /** "What Nett sends to OpenAI". */
  sentHeading: string;
  sent: readonly string[];
  /** "What never leaves Nett". */
  neverSentHeading: string;
  neverSent: readonly string[];
  /** The switch, in one sentence. */
  control: string;
}

export const AI_DISCLOSURE = {
  version: '2026-12-05-draft',
  approved: false,
  title: 'How Nett uses AI',
  intro:
    'Nett asks OpenAI to suggest a category for payments it can’t file by your rules or your earlier answers, and to read what you write when you choose Something else. AI only suggests: it never changes an amount or a balance, and nothing you write changes your ledger until you confirm it.',
  sentHeading: 'What Nett sends to OpenAI',
  sent: [
    'The merchant or description on a payment, as your bank wrote it, with whether money went in or out, its currency, and that it’s in Sri Lanka.',
    'The names of your spending categories.',
    'When you choose Something else: what you write, including any names in it, the payment and its amount, nearby payments it could be linked to, the names of your people, and what you asked Nett to remember about them.',
  ],
  neverSentHeading: 'What never leaves Nett',
  neverSent: [
    'Your account or card numbers, or your balances.',
    'The text of your bank messages, or reference and phone numbers.',
    'Your name, email address or anything else that says who you are.',
    'Payments that have nothing to do with the question.',
  ],
  control:
    'AI is on unless you switch it off in Settings. When it’s off, Nett files payments by your rules and asks you about the rest.',
} as const satisfies AiDisclosure;

/** The version a consent must name for AI to run. */
export const AI_DISCLOSURE_VERSION: string = AI_DISCLOSURE.version;
