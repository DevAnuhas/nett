/**
 * The AI pauses for a person without access (docs/billing.md §4, D-173): with enforcement on, the AI
 * gate answers `off` (cause `subscription`) for them, so a lapsed account costs nothing. Off by
 * default: facts without the billing fields decide as before.
 */
import { describe, expect, it } from 'vitest';
import { AI_DISCLOSURE_VERSION } from '@nett/core/ai-disclosure.ts';
import { AI_POLICY } from '../../../src/ai/config.ts';
import { decideAiGate } from '../../../src/ai/gate.ts';
import type { AiGateFacts } from '../../../src/ai/gate.ts';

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

describe('the AI gate under billing', () => {
  it('answers off for a person without access while enforcement is on', () => {
    expect(decideAiGate(facts({ billingEnforced: true, hasAccess: false }), AI_POLICY)).toStrictEqual({
      enabled: false,
      reason: 'off',
      cause: 'subscription',
    });
  });

  it('lets a person with access through while enforcement is on', () => {
    expect(decideAiGate(facts({ billingEnforced: true, hasAccess: true }), AI_POLICY)).toStrictEqual({
      enabled: true,
    });
  });

  it('ignores access while enforcement is off, and when the facts do not carry it', () => {
    expect(decideAiGate(facts({ billingEnforced: false, hasAccess: false }), AI_POLICY)).toStrictEqual({
      enabled: true,
    });
    expect(decideAiGate(facts(), AI_POLICY)).toStrictEqual({ enabled: true });
  });

  it('puts the person’s own choices first: their switch and consent answer before the subscription', () => {
    const lapsed = { billingEnforced: true, hasAccess: false };
    expect(decideAiGate(facts({ ...lapsed, aiEnabled: false }), AI_POLICY)).toMatchObject({
      cause: 'switch',
    });
    expect(decideAiGate(facts({ ...lapsed, consentVersion: null }), AI_POLICY)).toMatchObject({
      cause: 'consent',
    });
  });

  it('answers for the subscription before Nett’s own state (no model, the switch, the cap)', () => {
    const lapsed = { billingEnforced: true, hasAccess: false };
    expect(decideAiGate(facts({ ...lapsed, modelConfigured: false }), AI_POLICY)).toMatchObject({
      cause: 'subscription',
    });
    expect(decideAiGate(facts({ ...lapsed, global: 'cap' }), AI_POLICY)).toMatchObject({
      cause: 'subscription',
    });
  });
});
