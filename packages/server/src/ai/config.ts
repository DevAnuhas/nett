/**
 * The AI policy (docs/ai.md §15, D-117, D-121): the proposals still open for the owner, each in this
 * one place as config, so the owner's answer is a one-line change. Nothing else hard-codes them.
 *
 * The cap's next-day re-enable is the one proposal kept in the database instead
 * (`nett.ai_settings.cap_reenables_next_day`, default true): the spend cap is decided atomically
 * there, and the admin panel (phase D) changes it at run time.
 */
import { AI_DISCLOSURE_VERSION } from '@nett/core/ai-disclosure.ts';

export interface AiPolicy {
  /** The disclosure version a consent must name for AI to run (`@nett/core/ai-disclosure.ts`). */
  readonly disclosureVersion: string;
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
  existingPeopleNeedNotice: true,
  aiInDemo: false,
  explainsPerHour: 30,
  wordsClearedAfterDays: 30,
};
