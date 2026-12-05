/**
 * The switch and consent on the profile (docs/ai.md §8, contracts-ai.ts AiSettingsPatch and
 * AiProfileFields): what `access.updateProfile` accepts and what `access.getProfile` reads back.
 * The client sends the disclosure version it showed; only the current one is accepted, and the
 * server stamps the time itself. Consent is never withdrawn by PATCH: the switch turns AI off.
 */
import type { AiProfileFields, AiSettingsPatch } from '../contracts-ai.ts';
import { NettError } from '../errors.ts';
import { isoRequired } from '../platform/validate.ts';
import type { AiPolicy } from './config.ts';

/** What the consent rule reads from the policy. */
export type ConsentPolicy = Pick<AiPolicy, 'disclosureVersion' | 'existingPeopleNeedNotice'>;

/**
 * Whether a recorded consent counts: it names the current disclosure, or there is none and people
 * who signed up before AI need no notice. The gate and the profile both read it from here (D-123).
 */
export function consentCounts(version: string | null, policy: ConsentPolicy): boolean {
  if (version === policy.disclosureVersion) return true;
  return version === null && !policy.existingPeopleNeedNotice;
}

/** The profile's AI columns, as `select ai_enabled, ai_consent_version, ai_consent_at` returns them. */
export interface AiProfileRow {
  ai_enabled: boolean;
  ai_consent_version: string | null;
  ai_consent_at: Date | string | null;
}

/**
 * The fields `ProfileView` carries: the switch, the consent, whether it counts (the gate's own rule)
 * and the disclosure version the server holds as current. Half a consent (the database forbids it)
 * reads as none.
 */
export function aiProfileFields(row: AiProfileRow, policy: ConsentPolicy): AiProfileFields {
  const { ai_consent_version: version, ai_consent_at: at } = row;
  return {
    aiEnabled: row.ai_enabled,
    aiConsent: version === null || at === null ? null : { version, at: isoRequired(at) },
    // From the version alone, exactly as the gate reads it.
    aiConsented: consentCounts(version, policy),
    aiDisclosureVersion: policy.disclosureVersion,
  };
}

/** What a patch changes: undefined leaves the column as it is. */
export interface AiSettingsChange {
  aiEnabled: boolean | undefined;
  /** The version to record, stamped with the request's time. */
  consentVersion: string | undefined;
}

function consentVersion(value: unknown, currentVersion: string): string | undefined {
  if (value === undefined) return undefined;
  const version: unknown =
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Reflect.get(value, 'version')
      : null;
  if (typeof version !== 'string' || version === '') {
    throw new NettError('invalid_input', 'aiConsent must name the disclosure version that was shown');
  }
  if (version !== currentVersion) {
    throw new NettError(
      'invalid_input',
      'This explanation of how Nett uses AI is out of date. Show the current one, then try again.',
    );
  }
  return version;
}

/** The AI part of a profile patch, checked (`invalid_input` in words). Pure. */
export function aiSettingsPatch(patch: AiSettingsPatch, currentVersion: string): AiSettingsChange {
  const aiEnabled: unknown = patch.aiEnabled;
  if (aiEnabled !== undefined && typeof aiEnabled !== 'boolean') {
    throw new NettError('invalid_input', 'aiEnabled must be true or false');
  }
  return { aiEnabled, consentVersion: consentVersion(patch.aiConsent, currentVersion) };
}
