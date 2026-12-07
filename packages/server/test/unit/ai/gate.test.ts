/**
 * The AI gate's decision (docs/ai.md §8, §9, §11; D-117): every reason AI may not run for a person,
 * in its order, as a pure function of what the database said. The database side (nett.ai_gate,
 * the spend cap) is in test/db/ai/gate.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { AI_DISCLOSURE_VERSION } from '@nett/core/ai-disclosure.ts';
import { AI_POLICY } from '../../../src/ai/config.ts';
import { aiGateError, decideAiGate } from '../../../src/ai/gate.ts';
import type { AiGateFacts, AiGatePolicy } from '../../../src/ai/gate.ts';
import { aiUnavailableReason, NettError } from '../../../src/errors.ts';

function facts(over: Partial<AiGateFacts> = {}): AiGateFacts {
  return {
    aiEnabled: true,
    consentVersion: AI_DISCLOSURE_VERSION,
    isDemo: false,
    modelConfigured: true,
    global: 'on',
    ...over,
  };
}

function policy(over: Partial<AiGatePolicy> = {}): AiGatePolicy {
  return { ...AI_POLICY, ...over };
}

describe('decideAiGate', () => {
  it('runs AI when every condition holds', () => {
    expect(decideAiGate(facts(), policy())).toStrictEqual({ enabled: true });
  });

  it("is off when the person's switch is off", () => {
    expect(decideAiGate(facts({ aiEnabled: false }), policy())).toStrictEqual({
      enabled: false,
      reason: 'off',
      cause: 'switch',
    });
  });

  it('is off until the person has consented to a disclosure', () => {
    expect(decideAiGate(facts({ consentVersion: null }), policy())).toStrictEqual({
      enabled: false,
      reason: 'off',
      cause: 'consent',
    });
  });

  it('is off when the consent names an older disclosure version', () => {
    expect(decideAiGate(facts({ consentVersion: '2026-11-01-draft' }), policy())).toStrictEqual({
      enabled: false,
      reason: 'off',
      cause: 'consent',
    });
  });

  it('lets someone who never saw a disclosure run AI only when existing people need no notice', () => {
    const noNotice = policy({ existingPeopleNeedNotice: false });
    expect(decideAiGate(facts({ consentVersion: null }), noNotice)).toStrictEqual({ enabled: true });
    // A consent to an older version still waits for the new one: they saw a disclosure that changed.
    expect(decideAiGate(facts({ consentVersion: 'older' }), noNotice)).toMatchObject({ cause: 'consent' });
  });

  it('measures consent against the policy version, not a fixed string', () => {
    const next = policy({ disclosureVersion: '2027-01-01' });
    expect(decideAiGate(facts(), next)).toMatchObject({ cause: 'consent' });
    expect(decideAiGate(facts({ consentVersion: '2027-01-01' }), next)).toStrictEqual({ enabled: true });
  });

  it('is off in the demo workspace while the policy keeps AI out of it', () => {
    expect(decideAiGate(facts({ isDemo: true }), policy())).toStrictEqual({
      enabled: false,
      reason: 'off',
      cause: 'demo',
    });
    expect(decideAiGate(facts({ isDemo: true }), policy({ aiInDemo: true }))).toStrictEqual({
      enabled: true,
    });
  });

  it('is off when no model is configured (no OPENAI_API_KEY)', () => {
    expect(decideAiGate(facts({ modelConfigured: false }), policy())).toStrictEqual({
      enabled: false,
      reason: 'off',
      cause: 'no_model',
    });
  });

  it("is off when Nett's global switch is off, and cap when the spend cap was reached", () => {
    expect(decideAiGate(facts({ global: 'off' }), policy())).toStrictEqual({
      enabled: false,
      reason: 'off',
      cause: 'global',
    });
    expect(decideAiGate(facts({ global: 'cap' }), policy())).toStrictEqual({
      enabled: false,
      reason: 'cap',
      cause: 'cap',
    });
  });

  it("answers the person's own choices before Nett's, and the cap last", () => {
    expect(
      decideAiGate(facts({ aiEnabled: false, consentVersion: null, global: 'cap' }), policy()),
    ).toMatchObject({
      cause: 'switch',
    });
    expect(decideAiGate(facts({ consentVersion: null, isDemo: true }), policy())).toMatchObject({
      cause: 'consent',
    });
    expect(decideAiGate(facts({ isDemo: true, modelConfigured: false }), policy())).toMatchObject({
      cause: 'demo',
    });
    expect(decideAiGate(facts({ modelConfigured: false, global: 'cap' }), policy())).toMatchObject({
      cause: 'no_model',
    });
    expect(decideAiGate(facts({ global: 'off' }), policy())).toMatchObject({ reason: 'off' });
  });
});

describe('aiGateError', () => {
  it('raises ai_unavailable with the reason in detail, never the cause', () => {
    const offError = aiGateError({ enabled: false, reason: 'off', cause: 'consent' });
    expect(offError).toBeInstanceOf(NettError);
    expect(offError.code).toBe('ai_unavailable');
    expect(aiUnavailableReason(offError)).toBe('off');
    expect(offError.detail).toStrictEqual({ reason: 'off' });
    expect(aiUnavailableReason(aiGateError({ enabled: false, reason: 'cap', cause: 'cap' }))).toBe('cap');
  });
});

describe('the AI policy (AI_POLICY)', () => {
  it("holds docs/ai.md §15's resolved defaults, in one place", () => {
    expect(AI_POLICY).toStrictEqual({
      disclosureVersion: AI_DISCLOSURE_VERSION,
      disclosureApproved: false,
      liveInferenceAuthorized: false,
      existingPeopleNeedNotice: true,
      aiInDemo: false,
      explainsPerHour: 30,
      wordsClearedAfterDays: 30,
    });
  });
});
