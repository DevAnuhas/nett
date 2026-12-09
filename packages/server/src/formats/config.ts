/**
 * Learned formats' switch and settings (docs/learned-formats.md §2.5, §6; D-131).
 *
 * The switch is OFF, and turning the boolean on is not enough: learning runs only while the current
 * disclosure (the one people agree to) is approved, says it covers learning (`learnsFormats`) and is
 * at least the version written for it. Until the owner approves that wording no file or message
 * content can reach the model, whatever this file says.
 */
import { AI_DISCLOSURE } from '@nett/core/ai-disclosure.ts';
import type { AiDisclosure } from '@nett/core/ai-disclosure.ts';

export interface FormatLearningPolicy {
  /** Off until the owner approves the learned-formats disclosure and authorizes the calls. */
  readonly enabled: boolean;
  /** The first disclosure version that says what learning sends (`AI_DISCLOSURE_FORMATS_DRAFT`). */
  readonly disclosureVersion: string;
  /** Proposed: learning calls a person may make in any 24 hours. */
  readonly learnsPerDay: number;
}

export const FORMAT_LEARNING: FormatLearningPolicy = Object.freeze({
  enabled: false,
  disclosureVersion: '2026-12-10',
  learnsPerDay: 10,
});

/** The learning call: what it sends and how long it waits. Bump `promptVersion` with any change. */
export interface FormatSettings {
  readonly model: string;
  readonly promptVersion: string;
  /** The SMS wording call's prompt and schema. */
  readonly smsPromptVersion: string;
  readonly modelTimeoutMs: number;
  readonly maxOutputTokens: number;
}

export const FORMAT_SETTINGS: FormatSettings = {
  model: 'gpt-6-luna',
  promptVersion: 'format-1',
  smsPromptVersion: 'format-sms-1',
  modelTimeoutMs: 20_000,
  maxOutputTokens: 1500,
};

/**
 * True only when the switch is on and the current disclosure is approved, not a draft, says it
 * covers learning formats, and is at least the learned-formats version (ISO dates compare as text).
 */
export function formatLearningOn(
  policy: FormatLearningPolicy = FORMAT_LEARNING,
  current: AiDisclosure = AI_DISCLOSURE,
): boolean {
  return (
    policy.enabled &&
    current.approved &&
    current.learnsFormats === true &&
    !current.version.includes('draft') &&
    current.version >= policy.disclosureVersion
  );
}
