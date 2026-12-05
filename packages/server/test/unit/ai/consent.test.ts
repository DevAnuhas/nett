/**
 * The switch and consent on the profile (contracts-ai.ts AiSettingsPatch, AiProfileFields; docs/ai.md
 * §8): what PATCH may send, and how the stored columns read back. The database side is in
 * test/db/ai/profile.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { AI_DISCLOSURE_VERSION } from '@nett/core/ai-disclosure.ts';
import { aiProfileFields, aiSettingsPatch, consentCounts } from '../../../src/ai/consent.ts';
import { decideAiGate } from '../../../src/ai/gate.ts';
import type { AiProfileRow, ConsentPolicy } from '../../../src/ai/consent.ts';
import type { AiSettingsPatch } from '../../../src/contracts-ai.ts';
import { NettError } from '../../../src/errors.ts';

function refusal(patch: unknown): string {
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- runtime validation of values the type forbids
    aiSettingsPatch(patch as AiSettingsPatch, AI_DISCLOSURE_VERSION);
  } catch (error) {
    if (error instanceof NettError && error.code === 'invalid_input') return error.message;
    throw error;
  }
  throw new Error('expected invalid_input');
}

describe('aiSettingsPatch', () => {
  it('changes nothing when neither field is sent', () => {
    expect(aiSettingsPatch({}, AI_DISCLOSURE_VERSION)).toStrictEqual({
      aiEnabled: undefined,
      consentVersion: undefined,
    });
    expect(aiSettingsPatch({ aiEnabled: undefined }, AI_DISCLOSURE_VERSION)).toStrictEqual({
      aiEnabled: undefined,
      consentVersion: undefined,
    });
  });

  it('takes the switch as true or false only', () => {
    expect(aiSettingsPatch({ aiEnabled: false }, AI_DISCLOSURE_VERSION).aiEnabled).toBe(false);
    expect(aiSettingsPatch({ aiEnabled: true }, AI_DISCLOSURE_VERSION).aiEnabled).toBe(true);
    for (const aiEnabled of ['false', 0, null]) {
      expect(refusal({ aiEnabled })).toMatch(/aiEnabled/u);
    }
  });

  it('records consent only to the current disclosure version', () => {
    expect(
      aiSettingsPatch({ aiConsent: { version: AI_DISCLOSURE_VERSION } }, AI_DISCLOSURE_VERSION),
    ).toStrictEqual({
      aiEnabled: undefined,
      consentVersion: AI_DISCLOSURE_VERSION,
    });
    expect(refusal({ aiConsent: { version: '2026-11-01-draft' } })).toMatch(/out of date/iu);
    expect(refusal({ aiConsent: { version: `${AI_DISCLOSURE_VERSION} ` } })).toMatch(/out of date/iu);
  });

  it('refuses a consent without a version, or one that withdraws (null)', () => {
    for (const aiConsent of [null, {}, { version: 1 }, { version: '' }, 'yes', []]) {
      expect(refusal({ aiConsent })).toMatch(/aiConsent/u);
    }
  });
});

const POLICY: ConsentPolicy = { disclosureVersion: AI_DISCLOSURE_VERSION, existingPeopleNeedNotice: true };

describe('aiProfileFields', () => {
  it('reads no consent as null', () => {
    expect(
      aiProfileFields({ ai_enabled: true, ai_consent_version: null, ai_consent_at: null }, POLICY),
    ).toStrictEqual({
      aiEnabled: true,
      aiConsent: null,
      aiConsented: false,
      aiDisclosureVersion: AI_DISCLOSURE_VERSION,
    });
  });

  it('reads a consent as its version and when, in ISO 8601', () => {
    const at = new Date('2026-12-05T04:30:00.000Z');
    expect(
      aiProfileFields(
        { ai_enabled: false, ai_consent_version: AI_DISCLOSURE_VERSION, ai_consent_at: at },
        POLICY,
      ),
    ).toStrictEqual({
      aiEnabled: false,
      aiConsent: { version: AI_DISCLOSURE_VERSION, at: '2026-12-05T04:30:00.000Z' },
      aiConsented: true,
      aiDisclosureVersion: AI_DISCLOSURE_VERSION,
    });
  });

  // Half a consent can't be stored (profiles_ai_consent_pairs). Read anyway, it shows no consent
  // record, and counts exactly as the gate counts it: from the version alone.
  it('never reports half a consent, and counts it as the gate does', () => {
    expect(
      aiProfileFields(
        { ai_enabled: true, ai_consent_version: AI_DISCLOSURE_VERSION, ai_consent_at: null },
        POLICY,
      ),
    ).toMatchObject({ aiConsent: null, aiConsented: true });
  });

  it('names the version the server holds as current, whatever the consent names', () => {
    const at = new Date('2026-12-05T04:30:00.000Z');
    const fields = aiProfileFields(
      { ai_enabled: true, ai_consent_version: '2026-11-01-draft', ai_consent_at: at },
      POLICY,
    );
    expect([fields.aiConsent?.version, fields.aiConsented, fields.aiDisclosureVersion]).toStrictEqual([
      '2026-11-01-draft',
      false,
      AI_DISCLOSURE_VERSION,
    ]);
  });
});

/** A profile row with this consent: a version is always recorded with its time, none with none. */
function consentRow(version: string | null, at: Date): AiProfileRow {
  return { ai_enabled: true, ai_consent_version: version, ai_consent_at: version === null ? null : at };
}

// The profile's "agreed" and the gate's consent check are one rule, whatever the open policy says.
describe('consentCounts', () => {
  const versions = [AI_DISCLOSURE_VERSION, '2026-11-01-draft', null];
  const policies: ConsentPolicy[] = [
    { disclosureVersion: AI_DISCLOSURE_VERSION, existingPeopleNeedNotice: true },
    { disclosureVersion: AI_DISCLOSURE_VERSION, existingPeopleNeedNotice: false },
  ];

  it('counts the current version always, an old one never, and none only when no notice is needed', () => {
    expect(policies.map((p) => versions.map((v) => consentCounts(v, p)))).toStrictEqual([
      [true, false, false],
      [true, false, true],
    ]);
  });

  it('is what the profile reports and what the gate decides, for every version and policy', () => {
    const at = new Date('2026-12-05T04:30:00.000Z');
    const cases = policies.flatMap((policy) => versions.map((version) => ({ policy, version })));
    const profile = cases.map(
      ({ policy, version }) => aiProfileFields(consentRow(version, at), policy).aiConsented,
    );
    const gate = cases.map(
      ({ policy, version }) =>
        decideAiGate(
          { aiEnabled: true, consentVersion: version, isDemo: false, modelConfigured: true, global: 'on' },
          { ...policy, aiInDemo: false },
        ).enabled,
    );
    expect(profile).toStrictEqual(gate);
  });
});
