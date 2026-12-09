/**
 * Who may use Nett right now (docs/billing.md §4): one pure rule from the person's entitlement
 * row, whether they are the demo workspace, and the time. Synthetic rows only.
 */
import { describe, expect, it } from 'vitest';
import {
  ACCESS_STATES,
  BILLING_ENVIRONMENTS,
  BILLING_STORES,
  ENTITLEMENT,
  PERIOD_TYPES,
  accessFrom,
  isAppUserId,
} from '../src/billing.ts';
import type { EntitlementRow } from '../src/billing.ts';

const NOW = new Date('2026-12-10T08:00:00.000Z');
const HOUR = 3_600_000;

function row(over: Partial<EntitlementRow> = {}): EntitlementRow {
  return {
    active: true,
    periodType: 'normal',
    store: 'app_store',
    environment: 'production',
    productId: 'nett.monthly',
    expiresAt: new Date(NOW.getTime() + 24 * HOUR),
    willRenew: true,
    billingIssueAt: null,
    refreshedAt: new Date(NOW.getTime() - HOUR),
    ...over,
  };
}

describe('the vocabulary', () => {
  it('has one entitlement, named after the product', () => {
    expect(ENTITLEMENT).toBe('Nett'.toLowerCase());
  });

  it('lists the states, period types, stores and environments of the contract', () => {
    expect(ACCESS_STATES).toStrictEqual(['demo', 'trial', 'active', 'grace', 'lapsed', 'none']);
    expect(PERIOD_TYPES).toStrictEqual(['trial', 'intro', 'normal', 'prepaid']);
    expect(BILLING_STORES).toStrictEqual(['app_store', 'play_store', 'promotional', 'other']);
    expect(BILLING_ENVIRONMENTS).toStrictEqual(['production', 'sandbox']);
  });
});

describe('accessFrom', () => {
  it('is none, without access, for a person who never had the entitlement', () => {
    expect(accessFrom(null, { isDemo: false, now: NOW })).toStrictEqual({
      state: 'none',
      hasAccess: false,
      expiresAt: null,
      willRenew: null,
      store: null,
      environment: null,
    });
  });

  it('is active for a live paid period, with the row as the view', () => {
    const expiresAt = new Date(NOW.getTime() + 24 * HOUR);
    expect(accessFrom(row({ expiresAt }), { isDemo: false, now: NOW })).toStrictEqual({
      state: 'active',
      hasAccess: true,
      expiresAt,
      willRenew: true,
      store: 'app_store',
      environment: 'production',
    });
  });

  it('is trial for a live trial period', () => {
    const access = accessFrom(row({ periodType: 'trial' }), { isDemo: false, now: NOW });
    expect(access.state).toBe('trial');
    expect(access.hasAccess).toBe(true);
  });

  it.each(['intro', 'normal', 'prepaid'] as const)('is active for a live %s period', (periodType) => {
    const access = accessFrom(row({ periodType }), { isDemo: false, now: NOW });
    expect(access.state).toBe('active');
    expect(access.hasAccess).toBe(true);
  });

  it('is grace while the store retries a failed renewal and access continues', () => {
    const access = accessFrom(row({ billingIssueAt: new Date(NOW.getTime() - HOUR) }), {
      isDemo: false,
      now: NOW,
    });
    expect(access.state).toBe('grace');
    expect(access.hasAccess).toBe(true);
  });

  it('puts a billing issue before a trial: a trial whose first charge failed is in grace', () => {
    const access = accessFrom(row({ periodType: 'trial', billingIssueAt: NOW }), { isDemo: false, now: NOW });
    expect(access.state).toBe('grace');
  });

  it('is lapsed once RevenueCat says the entitlement is not active', () => {
    const access = accessFrom(row({ active: false }), { isDemo: false, now: NOW });
    expect(access.state).toBe('lapsed');
    expect(access.hasAccess).toBe(false);
  });

  it('is lapsed for an inactive row with a billing issue (no grace period: access ended)', () => {
    const access = accessFrom(row({ active: false, billingIssueAt: NOW }), { isDemo: false, now: NOW });
    expect(access.state).toBe('lapsed');
  });

  it('is lapsed when expires_at has passed, even before the expiry webhook lands', () => {
    const access = accessFrom(row({ expiresAt: new Date(NOW.getTime() - 1) }), { isDemo: false, now: NOW });
    expect(access.state).toBe('lapsed');
    expect(access.hasAccess).toBe(false);
  });

  it('is lapsed with expiry exactly at now: access lasts until, not through, expires_at', () => {
    const access = accessFrom(row({ expiresAt: new Date(NOW) }), { isDemo: false, now: NOW });
    expect(access.state).toBe('lapsed');
  });

  it('is active one millisecond before expiry', () => {
    const access = accessFrom(row({ expiresAt: new Date(NOW.getTime() + 1) }), { isDemo: false, now: NOW });
    expect(access.state).toBe('active');
  });

  it('is active with no expiry at all (an entitlement that does not end)', () => {
    const access = accessFrom(row({ expiresAt: null, store: 'promotional' }), { isDemo: false, now: NOW });
    expect(access.state).toBe('active');
    expect(access.expiresAt).toBeNull();
  });

  it('keeps an expired trial lapsed, not trial', () => {
    const access = accessFrom(row({ periodType: 'trial', expiresAt: new Date(NOW.getTime() - HOUR) }), {
      isDemo: false,
      now: NOW,
    });
    expect(access.state).toBe('lapsed');
  });

  it('keeps an expired grace row lapsed: the grace period ended', () => {
    const access = accessFrom(row({ billingIssueAt: NOW, expiresAt: new Date(NOW.getTime() - 1) }), {
      isDemo: false,
      now: NOW,
    });
    expect(access.state).toBe('lapsed');
  });

  it('reports a missed renewal as lapsed with willRenew still true (the hourly jobs re-read it)', () => {
    const access = accessFrom(row({ expiresAt: new Date(NOW.getTime() - HOUR), willRenew: true }), {
      isDemo: false,
      now: NOW,
    });
    expect(access).toMatchObject({ state: 'lapsed', willRenew: true });
  });

  it('counts sandbox purchases: App Review and TestFlight buy there (D-153)', () => {
    const access = accessFrom(row({ environment: 'sandbox' }), { isDemo: false, now: NOW });
    expect(access).toMatchObject({ state: 'active', hasAccess: true, environment: 'sandbox' });
  });

  it('says whether it renews, from the row', () => {
    expect(accessFrom(row({ willRenew: false }), { isDemo: false, now: NOW }).willRenew).toBe(false);
  });

  describe('the demo workspace overrides everything', () => {
    it('has access with no row', () => {
      expect(accessFrom(null, { isDemo: true, now: NOW })).toStrictEqual({
        state: 'demo',
        hasAccess: true,
        expiresAt: null,
        willRenew: null,
        store: null,
        environment: null,
      });
    });

    it.each([
      ['a lapsed row', row({ active: false })],
      ['an expired row', row({ expiresAt: new Date(NOW.getTime() - HOUR) })],
      ['a live trial', row({ periodType: 'trial' })],
      ['a billing issue', row({ billingIssueAt: NOW })],
    ])('is demo with %s, and shows none of it', (_what, demoRow) => {
      expect(accessFrom(demoRow, { isDemo: true, now: NOW })).toStrictEqual({
        state: 'demo',
        hasAccess: true,
        expiresAt: null,
        willRenew: null,
        store: null,
        environment: null,
      });
    });
  });

  describe('clock skew between the server and the row', () => {
    it('decides by expires_at and now only: a row refreshed "in the future" is still judged now', () => {
      const ahead = row({
        refreshedAt: new Date(NOW.getTime() + 2 * HOUR),
        expiresAt: new Date(NOW.getTime() + HOUR),
      });
      expect(accessFrom(ahead, { isDemo: false, now: NOW }).state).toBe('active');
    });

    it('does not stretch access for a slow clock: an expiry a second ago is lapsed', () => {
      const behind = row({ expiresAt: new Date(NOW.getTime() - 1000), refreshedAt: NOW });
      expect(accessFrom(behind, { isDemo: false, now: NOW }).state).toBe('lapsed');
    });

    it('answers for whatever now it is given (an injected request clock)', () => {
      const r = row({ expiresAt: new Date('2026-12-11T00:00:00.000Z') });
      expect(accessFrom(r, { isDemo: false, now: new Date('2026-12-10T23:59:59.999Z') }).state).toBe(
        'active',
      );
      expect(accessFrom(r, { isDemo: false, now: new Date('2026-12-11T00:00:00.000Z') }).state).toBe(
        'lapsed',
      );
    });
  });

  it('never mutates the row it reads', () => {
    const r = row();
    const copy = structuredClone(r);
    accessFrom(r, { isDemo: false, now: NOW });
    expect(r).toStrictEqual(copy);
  });

  it('grants access exactly in the demo, trial, active and grace states', () => {
    const cases: [EntitlementRow | null, boolean][] = [
      [null, false],
      [row(), false],
      [row({ periodType: 'trial' }), false],
      [row({ billingIssueAt: NOW }), false],
      [row({ active: false }), false],
      [null, true],
    ];
    for (const [r, isDemo] of cases) {
      const access = accessFrom(r, { isDemo, now: NOW });
      expect(access.hasAccess).toBe(['demo', 'trial', 'active', 'grace'].includes(access.state));
    }
  });
});

describe('isAppUserId', () => {
  it('accepts a lowercase UUID, the only id the app configures RevenueCat with', () => {
    expect(isAppUserId('0b6f4f3e-5a52-4b7e-9d21-3f0c1d2e4a51')).toBe(true);
  });

  it.each([
    ['uppercase (Swift uuidString)', '0B6F4F3E-5A52-4B7E-9D21-3F0C1D2E4A51'],
    ['mixed case', '0b6f4f3e-5A52-4b7e-9d21-3f0c1d2e4a51'],
    ['an anonymous RevenueCat id', '$RCAnonymousID:0b6f4f3e5a524b7e9d213f0c1d2e4a51'],
    ['no hyphens', '0b6f4f3e5a524b7e9d213f0c1d2e4a51'],
    ['surrounding spaces', ' 0b6f4f3e-5a52-4b7e-9d21-3f0c1d2e4a51 '],
    ['a trailing newline', '0b6f4f3e-5a52-4b7e-9d21-3f0c1d2e4a51\n'],
    ['the nil uuid', '00000000-0000-0000-0000-000000000000'],
    ['empty', ''],
    ['a path', '../customers'],
  ])('refuses %s', (_what, id) => {
    expect(isAppUserId(id)).toBe(false);
  });

  it.each([null, undefined, 42, {}, ['0b6f4f3e-5a52-4b7e-9d21-3f0c1d2e4a51']])('refuses %j', (value) => {
    expect(isAppUserId(value)).toBe(false);
  });
});
