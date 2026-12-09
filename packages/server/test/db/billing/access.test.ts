/**
 * Who may use Nett (docs/billing.md §4, D-173): billing.getAccess and the one check every surface
 * goes through, billing.requireAccess, with its always-open calls as data. Rows are written the way
 * the server writes them (the system path); the reads go through withUser.
 */
import { afterAll, describe, expect, it } from 'vitest';
import type { StoreEntitlement } from '@nett/core/billing.ts';
import {
  ALWAYS_OPEN_CALLS,
  SUBSCRIPTION_REQUIRED_MESSAGE,
  getAccess,
  isAlwaysOpen,
  isSubscriptionRequired,
  requireAccess,
  subscriptionRequired,
} from '../../../src/billing.ts';
import type { AccessCall } from '../../../src/contracts-billing.ts';
import { NettError } from '../../../src/errors.ts';
import { writeEntitlement } from '../../../src/system.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from '../platform/outcomes.ts';
import { HOUR, entitlement } from './kit.ts';

const NOW = new Date('2026-12-10T08:00:00.000Z');
const LATER = new Date(NOW.getTime() + 14 * 24 * HOUR);

/** What requireAccess says for the user: 'ok' or the refusal. */
async function checked(user: TestUser, call: AccessCall): Promise<string> {
  try {
    await asUser(user, async (ctx) => requireAccess(ctx, call), { now: NOW, readOnly: true });
    return 'ok';
  } catch (error) {
    return isSubscriptionRequired(error) ? 'subscription_required' : codeOf(error);
  }
}

describe('billing access', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function personWith(label: string, row: StoreEntitlement | null): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    if (row !== null) await writeEntitlement(testSql(), user.userId, row, new Date(NOW.getTime() - HOUR));
    return user;
  }

  it('shows a person who never subscribed as none', async () => {
    const user = await personWith('acc-none', null);
    await expect(asUser(user, async (ctx) => getAccess(ctx), { now: NOW })).resolves.toStrictEqual({
      state: 'none',
      hasAccess: false,
      expiresAt: null,
      willRenew: null,
      store: null,
      environment: null,
    });
  });

  it('shows a live trial with its expiry as ISO 8601, in a read-only transaction', async () => {
    const user = await personWith('acc-trial', entitlement({ periodType: 'trial', expiresAt: LATER }));
    await expect(
      asUser(user, async (ctx) => getAccess(ctx), { now: NOW, readOnly: true }),
    ).resolves.toStrictEqual({
      state: 'trial',
      hasAccess: true,
      expiresAt: LATER.toISOString(),
      willRenew: true,
      store: 'app_store',
      environment: 'production',
    });
  });

  it('shows the demo workspace as demo, whatever it holds', async () => {
    const user = await personWith('acc-demo', null);
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${user.userId}`;
    await expect(asUser(user, async (ctx) => getAccess(ctx), { now: NOW })).resolves.toMatchObject({
      state: 'demo',
      hasAccess: true,
    });
  });

  it('decides at the request clock: lapsed once expires_at has passed', async () => {
    const user = await personWith('acc-expiring', entitlement({ expiresAt: LATER }));
    const at = async (now: Date) => asUser(user, async (ctx) => getAccess(ctx), { now });
    await expect(at(new Date(LATER.getTime() - 1))).resolves.toMatchObject({ state: 'active' });
    await expect(at(LATER)).resolves.toMatchObject({ state: 'lapsed', hasAccess: false });
  });

  it('lets trial, active, grace and demo through for everything', async () => {
    const [trial, active, grace, demo] = await Promise.all([
      personWith('acc-ok-trial', entitlement({ periodType: 'trial', expiresAt: LATER })),
      personWith('acc-ok-active', entitlement({ expiresAt: LATER, environment: 'sandbox' })),
      personWith('acc-ok-grace', entitlement({ billingIssue: true, expiresAt: LATER })),
      personWith('acc-ok-demo', null),
    ]);
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
    await expect(
      Promise.all([trial, active, grace, demo].map(async (u) => checked(u, 'workspace'))),
    ).resolves.toStrictEqual(['ok', 'ok', 'ok', 'ok']);
  });

  it('refuses none, lapsed and expired with subscription_required', async () => {
    const [none, lapsed, expired] = await Promise.all([
      personWith('acc-no-none', null),
      personWith('acc-no-lapsed', entitlement({ active: false, expiresAt: LATER })),
      personWith('acc-no-expired', entitlement({ expiresAt: new Date(NOW.getTime() - 1) })),
    ]);
    await expect(
      Promise.all([none, lapsed, expired].map(async (u) => checked(u, 'workspace'))),
    ).resolves.toStrictEqual(['subscription_required', 'subscription_required', 'subscription_required']);
  });

  it.each(ALWAYS_OPEN_CALLS.map((call) => [call]))('keeps %s open without a subscription', async (call) => {
    const user = await personWith(`acc-open-${call.replaceAll(/[._]/gu, '-')}`, null);
    await expect(checked(user, call)).resolves.toBe('ok');
  });

  it('answers an always-open call without reading anything (it works for an account with no profile)', async () => {
    const ghost: TestUser = { userId: crypto.randomUUID(), email: 'ghost@nett.test' };
    await expect(checked(ghost, 'sign_out')).resolves.toBe('ok');
    await expect(checked(ghost, 'workspace')).resolves.toBe('not_found');
  });
});

describe('the always-open calls, as data', () => {
  it('are exactly the ones billing.md §4 names', () => {
    expect([...ALWAYS_OPEN_CALLS].toSorted()).toStrictEqual(
      [
        'account.delete',
        'activity.read',
        'agents.revoke',
        'auth.apple_code',
        'devices',
        'export',
        'memory.delete',
        'news.consent',
        'onboarding.save',
        'profile.read',
        'profile.update',
        'push_tokens',
        'shortcut.setup',
        'sign_out',
        'sms_senders',
        'subscription.read',
        'subscription.refresh',
      ].toSorted(),
    );
  });

  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf', ''])(
    'never counts %j as open: only the listed names do',
    (name) => {
      expect(isAlwaysOpen(name)).toBe(false);
    },
  );

  it('never includes the rest of Nett', () => {
    expect(isAlwaysOpen('workspace')).toBe(false);
    expect(ALWAYS_OPEN_CALLS.every((call) => isAlwaysOpen(call))).toBe(true);
  });

  it('is frozen, so no adapter can open more at runtime', () => {
    expect(Object.isFrozen(ALWAYS_OPEN_CALLS)).toBe(true);
  });
});

describe('the refusal', () => {
  it('is a denial carrying subscription_required, in words for people', () => {
    const error = subscriptionRequired();
    expect(error).toBeInstanceOf(NettError);
    expect(error).toMatchObject({
      code: 'permission_denied',
      message: SUBSCRIPTION_REQUIRED_MESSAGE,
      detail: { refusal: 'subscription_required' },
    });
    expect(SUBSCRIPTION_REQUIRED_MESSAGE).not.toMatch(/\d/u);
  });

  it('is told apart from other denials', () => {
    expect(isSubscriptionRequired(subscriptionRequired())).toBe(true);
    expect(isSubscriptionRequired(new NettError('permission_denied', 'read-only token'))).toBe(false);
    expect(isSubscriptionRequired(new NettError('conflict', 'x', { refusal: 'subscription_required' }))).toBe(
      false,
    );
    expect(isSubscriptionRequired(new Error('subscription_required'))).toBe(false);
  });
});
