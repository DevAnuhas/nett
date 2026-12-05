/**
 * The switch and consent on the profile (contracts-ai.ts AiSettingsPatch, AiProfileFields; docs/ai.md
 * §8): what PATCH may send, and how the stored columns read back. The database side is in
 * test/db/ai/profile.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { AI_DISCLOSURE_VERSION } from '@nett/core/ai-disclosure.ts';
import { aiProfileFields, aiSettingsPatch } from '../../../src/ai/consent.ts';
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

describe('aiProfileFields', () => {
  it('reads no consent as null', () => {
    expect(
      aiProfileFields(
        { ai_enabled: true, ai_consent_version: null, ai_consent_at: null },
        AI_DISCLOSURE_VERSION,
      ),
    ).toStrictEqual({
      aiEnabled: true,
      aiConsent: null,
      aiDisclosureVersion: AI_DISCLOSURE_VERSION,
    });
  });

  it('reads a consent as its version and when, in ISO 8601', () => {
    const at = new Date('2026-12-05T04:30:00.000Z');
    expect(
      aiProfileFields(
        { ai_enabled: false, ai_consent_version: AI_DISCLOSURE_VERSION, ai_consent_at: at },
        AI_DISCLOSURE_VERSION,
      ),
    ).toStrictEqual({
      aiEnabled: false,
      aiConsent: { version: AI_DISCLOSURE_VERSION, at: '2026-12-05T04:30:00.000Z' },
      aiDisclosureVersion: AI_DISCLOSURE_VERSION,
    });
  });

  it('never reports half a consent (the database forbids it; the reader agrees)', () => {
    expect(
      aiProfileFields(
        { ai_enabled: true, ai_consent_version: AI_DISCLOSURE_VERSION, ai_consent_at: null },
        AI_DISCLOSURE_VERSION,
      ).aiConsent,
    ).toBeNull();
  });

  it('names the version the server holds as current, whatever the consent names', () => {
    const at = new Date('2026-12-05T04:30:00.000Z');
    const fields = aiProfileFields(
      { ai_enabled: true, ai_consent_version: '2026-11-01-draft', ai_consent_at: at },
      AI_DISCLOSURE_VERSION,
    );
    expect([fields.aiConsent?.version, fields.aiDisclosureVersion]).toStrictEqual([
      '2026-11-01-draft',
      AI_DISCLOSURE_VERSION,
    ]);
  });
});
