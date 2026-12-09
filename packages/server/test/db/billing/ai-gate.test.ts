/**
 * The AI gate reads the person's subscription when the runtime enforces it (docs/billing.md §4,
 * D-173): `checkAiGate` with ports marked `requireSubscription` answers `off` (cause
 * `subscription`) for a person without access. Nett's global AI switch may be flipped by another
 * file at any moment, so a person with access is only checked not to be refused for the
 * subscription.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { AI_DISCLOSURE_VERSION } from '@nett/core/ai-disclosure.ts';
import { updateProfile } from '../../../src/access.ts';
import { checkAiGate } from '../../../src/ai/gate.ts';
import type { AiPorts } from '../../../src/contracts-ai-model.ts';
import { aiPortsUnderBilling } from '../../../src/billing.ts';
import { writeEntitlement } from '../../../src/system.ts';
import { liveEntitlement } from '../../support/revenuecat-fake.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

/** A model that must never be called: the gate decides before any call. */
const PORTS: AiPorts = {
  model: {
    decideCategory: async () => {
      throw new Error('the gate called the model');
    },
    readExplanation: async () => {
      throw new Error('the gate called the model');
    },
  },
};

async function causeOf(user: TestUser, ports: AiPorts | null): Promise<string> {
  const answer = await asUser(user, async (ctx) => checkAiGate(ctx, ports), { readOnly: true });
  return answer.enabled ? 'enabled' : answer.cause;
}

describe('the AI gate and the subscription', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function consenting(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    await asUser(user, async (ctx) => updateProfile(ctx, { aiConsent: { version: AI_DISCLOSURE_VERSION } }));
    return user;
  }

  it('pauses the AI for a person without access when the runtime enforces the subscription', async () => {
    const [none, lapsed] = await Promise.all([consenting('aig-none'), consenting('aig-lapsed')]);
    await writeEntitlement(testSql(), lapsed.userId, liveEntitlement({ active: false }), new Date());
    const enforced = aiPortsUnderBilling(PORTS, true);
    await expect(Promise.all([causeOf(none, enforced), causeOf(lapsed, enforced)])).resolves.toStrictEqual([
      'subscription',
      'subscription',
    ]);
  });

  it('never refuses a person with access, or the demo, for the subscription', async () => {
    const [trial, demo] = await Promise.all([consenting('aig-trial'), consenting('aig-demo')]);
    await writeEntitlement(testSql(), trial.userId, liveEntitlement({ periodType: 'trial' }), new Date());
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
    const enforced = aiPortsUnderBilling(PORTS, true);
    const causes = await Promise.all([causeOf(trial, enforced), causeOf(demo, enforced)]);
    expect(causes.filter((c) => c === 'subscription')).toStrictEqual([]);
  });

  it('leaves the gate as it was while enforcement is off', async () => {
    const none = await consenting('aig-off');
    const cause = await causeOf(none, aiPortsUnderBilling(PORTS, false));
    expect(cause).not.toBe('subscription');
  });

  it('keeps no model as no model: marking null ports changes nothing', () => {
    expect(aiPortsUnderBilling(null, true)).toBeNull();
    expect(aiPortsUnderBilling(PORTS, false)).toBe(PORTS);
    expect(aiPortsUnderBilling(PORTS, true)).toStrictEqual({ ...PORTS, requireSubscription: true });
  });
});
