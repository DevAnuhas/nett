/**
 * The signed-in person's own news consent (news/consent.ts, docs/email.md, D-176, D-188): what
 * onboarding's save and the Settings switch record, what Settings reads, and the activity-log row.
 * Each test makes its own users.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { getConsent, recordConsent } from '../../../src/news/consent.ts';
import type { RecordConsentInput } from '../../../src/contracts-news.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { outcomes } from '../platform/outcomes.ts';
import { confirmedUser, subscriberOf } from './kit.ts';

const T0 = new Date('2026-12-10T08:00:00.000Z');
const T1 = new Date('2026-12-11T08:00:00.000Z');

async function record(user: TestUser, input: RecordConsentInput, now = T0): Promise<unknown> {
  return asUser(user, async (ctx) => recordConsent(ctx, input), { now });
}

/** recordConsent with whatever an adapter might pass, unchecked by the compiler (as JSON arrives). */
async function recordUnchecked(user: TestUser, input: Record<string, unknown>): Promise<unknown> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the point: input the types would refuse
  return record(user, input as unknown as RecordConsentInput);
}

async function auditRows(user: TestUser): Promise<{ action: string; detail: unknown }[]> {
  return [
    ...(await testSql()<{ action: string; detail: unknown }[]>`
      select action, detail from nett.audit_log where owner_id = ${user.userId} and action = 'news.consent'
      order by at, id`),
  ];
}

describe('news consent', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function person(label: string, confirmed = true): Promise<TestUser> {
    const user = confirmed ? await confirmedUser(label) : await createTestUser(label);
    users.push(user);
    return user;
  }

  it('records onboarding’s ticked box, shows it, and logs it without the address', async () => {
    const user = await person('news-consent-on');
    const result = await record(user, { optIn: true, source: 'onboarding', consentVersion: 'onboarding-v1' });
    expect({ result, audit: await auditRows(user) }).toStrictEqual({
      result: {
        outcome: 'recorded',
        consent: {
          subscribed: true,
          source: 'onboarding',
          consentVersion: 'onboarding-v1',
          at: T0.toISOString(),
        },
      },
      audit: [
        {
          action: 'news.consent',
          detail: { state: 'subscribed', source: 'onboarding', consentVersion: 'onboarding-v1' },
        },
      ],
    });
    expect(JSON.stringify(await auditRows(user))).not.toContain(user.email);
  });

  it('records a Settings withdrawal at once, and changes nothing for the same choice twice', async () => {
    const user = await person('news-consent-off');
    await record(user, { optIn: true, source: 'settings', consentVersion: 'settings-v1' });
    const off = await record(user, { optIn: false, source: 'settings', consentVersion: null }, T1);
    const again = await record(user, { optIn: false, source: 'settings', consentVersion: null }, T1);
    const logged = await auditRows(user);
    expect({ off, again, logged: logged.length }).toStrictEqual({
      off: {
        outcome: 'recorded',
        consent: { subscribed: false, source: 'settings', consentVersion: null, at: T1.toISOString() },
      },
      again: {
        outcome: 'unchanged',
        consent: { subscribed: false, source: 'settings', consentVersion: null, at: T1.toISOString() },
      },
      logged: 2,
    });
  });

  it('records nothing for an address Auth has not confirmed, and says so', async () => {
    const user = await person('news-consent-unconfirmed', false);
    await expect(
      record(user, { optIn: true, source: 'onboarding', consentVersion: 'onboarding-v1' }),
    ).resolves.toStrictEqual({
      outcome: 'email_unconfirmed',
      consent: { subscribed: false, source: null, consentVersion: null, at: null },
    });
    await expect(subscriberOf(user.userId)).resolves.toBeNull();
  });

  it('shows nothing for a person who never chose', async () => {
    const user = await person('news-consent-none');
    await expect(asUser(user, async (ctx) => getConsent(ctx))).resolves.toStrictEqual({
      subscribed: false,
      source: null,
      consentVersion: null,
      at: null,
    });
  });

  it('refuses a choice it cannot record, writing nothing', async () => {
    const user = await person('news-consent-invalid');
    const bad = [
      { optIn: true, source: 'onboarding', consentVersion: null },
      { optIn: true, source: 'footer', consentVersion: 'footer-v1' },
      { optIn: 'yes', source: 'settings', consentVersion: 'settings-v1' },
      { optIn: false, source: 'settings', consentVersion: 'Not A Version' },
    ];
    await expect(outcomes(bad.map(async (input) => recordUnchecked(user, input)))).resolves.toStrictEqual([
      'invalid_input',
      'invalid_input',
      'invalid_input',
      'invalid_input',
    ]);
    expect({ row: await subscriberOf(user.userId), audit: await auditRows(user) }).toStrictEqual({
      row: null,
      audit: [],
    });
  });

  it('never lets one person record or read another’s consent', async () => {
    const [alice, bob] = await Promise.all([person('news-consent-a'), person('news-consent-b')]);
    await record(alice, { optIn: true, source: 'settings', consentVersion: 'settings-v1' });
    await expect(asUser(bob, async (ctx) => getConsent(ctx))).resolves.toStrictEqual({
      subscribed: false,
      source: null,
      consentVersion: null,
      at: null,
    });
    const [aliceRow, bobRow] = await Promise.all([subscriberOf(alice.userId), subscriberOf(bob.userId)]);
    expect([aliceRow?.state, bobRow]).toStrictEqual(['subscribed', null]);
  });
});
