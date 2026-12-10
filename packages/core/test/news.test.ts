/**
 * News rules (docs/email.md "Senders on nettsavings.com", D-176, D-188..D-191): one pure module for
 * what an address is, what a token looks like, the daily cap, which consent wins, what the footer
 * answers and what reaches Resend. Synthetic addresses only.
 */
import { describe, expect, it } from 'vitest';
import {
  CONSENT_STATES,
  EMAIL_MAX_LENGTH,
  NEWS_DAILY_CAP_DEFAULT,
  NEWS_SIGNUPS_PER_ADDRESS_HOUR,
  NEWS_SIGNUPS_PER_IP_HOUR,
  NEWS_TOKEN_TTL_MS,
  SETUP_STEPS,
  consentChangeApplies,
  contactFields,
  footerAnswer,
  isConsentVersion,
  isNewsToken,
  normalizeEmail,
  parseDailyCap,
  signupDecision,
  syncPlan,
  unsubscribedByPerson,
  withinDailyCap,
} from '../src/news.ts';
import type { SignupDecision } from '../src/news.ts';

const NOW = new Date('2026-12-10T08:00:00.000Z');
const EARLIER = new Date('2026-12-10T07:00:00.000Z');
const LIMITS = { perIp: 10, perAddress: 3, cap: 40 };

function label(n: number): string {
  return 'a'.repeat(n);
}

function decide(ip: number, address: number, sent: number): SignupDecision {
  return signupDecision({ ipLastHour: ip, addressLastHour: address, sentToday: sent }, LIMITS);
}

const KNOWN = {
  settled: true,
  sameAddress: true,
  noOtherContacts: true,
  subscribed: true,
  hasContact: true,
  propertiesChanged: false,
};

function plan(over: Partial<typeof KNOWN> = {}): string {
  return syncPlan({ ...KNOWN, ...over });
}

describe('normalizeEmail', () => {
  it('trims and lowercases a plain address', () => {
    expect(
      [
        ' Reader@Example.TEST ',
        'first.last+news@mail.nett.test',
        "o'brien@nett.test",
        'x@xn--bcher-kva.test',
      ].map((e) => normalizeEmail(e)),
    ).toStrictEqual([
      'reader@example.test',
      'first.last+news@mail.nett.test',
      "o'brien@nett.test",
      'x@xn--bcher-kva.test',
    ]);
  });

  it('refuses what is not one address Resend can send to', () => {
    const refused = [
      '',
      '   ',
      'no-at-sign.test',
      'two@@nett.test',
      'a@b@nett.test',
      '@nett.test',
      'reader@',
      'reader@localhost',
      'reader@nett',
      'reader@nett.t',
      'reader@nett.123',
      'reader@-nett.test',
      'reader@nett-.test',
      'reader@nett..test',
      '.reader@nett.test',
      'reader.@nett.test',
      'rea..der@nett.test',
      'rea der@nett.test',
      'reader@nett .test',
      '"quoted"@nett.test',
      'reader(comment)@nett.test',
      'reader@[192.0.2.1]',
      'réader@nett.test',
      'reader@nétt.test',
      'reader\n@nett.test',
      'reader@nett.test\u0000',
      'Reader <reader@nett.test>',
      'reader@nett.test,other@nett.test',
    ];
    expect(refused.map((e) => normalizeEmail(e))).toStrictEqual(refused.map(() => null));
  });

  it('refuses anything that is not a string', () => {
    expect([null, undefined, 42, {}, ['a@nett.test']].map((v) => normalizeEmail(v))).toStrictEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it('holds the lengths: 254 in all, 64 before the @, 63 per domain label', () => {
    const domain = `${label(63)}.${label(63)}.${label(63)}.${label(55)}.test`;
    const longest = `${label(1)}@${domain}`;
    expect(longest).toHaveLength(EMAIL_MAX_LENGTH);
    expect({
      longest: normalizeEmail(longest),
      tooLong: normalizeEmail(`${label(2)}@${domain}`),
      local64: normalizeEmail(`${label(64)}@nett.test`),
      local65: normalizeEmail(`${label(65)}@nett.test`),
      label63: normalizeEmail(`r@${label(63)}.test`),
      label64: normalizeEmail(`r@${label(64)}.test`),
    }).toStrictEqual({
      longest,
      tooLong: null,
      local64: `${label(64)}@nett.test`,
      local65: null,
      label63: `r@${label(63)}.test`,
      label64: null,
    });
  });
});

describe('tokens and consent versions', () => {
  it('knows a token by its shape: 43 URL-safe base64 characters (32 random bytes)', () => {
    expect(
      [
        'A'.repeat(43),
        'abcDEF0123456789-_abcDEF0123456789-_abcDEF0',
        'A'.repeat(42),
        'A'.repeat(44),
        `${'A'.repeat(42)}=`,
        `${'A'.repeat(42)}+`,
        `${'A'.repeat(42)}/`,
        42,
        null,
      ].map((t) => isNewsToken(t)),
    ).toStrictEqual([true, true, false, false, false, false, false, false, false]);
  });

  it('keeps 7 days between a signup and its link expiring', () => {
    expect(NEWS_TOKEN_TTL_MS).toBe(7 * 24 * 3_600_000);
  });

  it('takes a consent version that names a wording, and nothing else', () => {
    expect(
      [
        'footer-2026-12',
        'onboarding.v1',
        'v2',
        'a',
        'a'.repeat(32),
        'a'.repeat(33),
        'Footer',
        '-v1',
        'v 1',
        '',
      ].map((v) => isConsentVersion(v)),
    ).toStrictEqual([true, true, true, true, true, false, false, false, false, false]);
  });
});

describe('the daily cap', () => {
  it('defaults to 40 a day and reads a whole number from 0 up', () => {
    expect({
      unset: parseDailyCap(null),
      empty: parseDailyCap('  '),
      forty: parseDailyCap('40'),
      zero: parseDailyCap('0'),
      paid: parseDailyCap('3000'),
      negative: parseDailyCap('-1'),
      fraction: parseDailyCap('2.5'),
      words: parseDailyCap('forty'),
      huge: parseDailyCap('1000001'),
    }).toStrictEqual({
      unset: { cap: NEWS_DAILY_CAP_DEFAULT, valid: true },
      empty: { cap: NEWS_DAILY_CAP_DEFAULT, valid: true },
      forty: { cap: 40, valid: true },
      zero: { cap: 0, valid: true },
      paid: { cap: 3000, valid: true },
      negative: { cap: NEWS_DAILY_CAP_DEFAULT, valid: false },
      fraction: { cap: NEWS_DAILY_CAP_DEFAULT, valid: false },
      words: { cap: NEWS_DAILY_CAP_DEFAULT, valid: false },
      huge: { cap: NEWS_DAILY_CAP_DEFAULT, valid: false },
    });
    expect(NEWS_DAILY_CAP_DEFAULT).toBe(40);
  });

  it('lets a send through only while the day has room', () => {
    expect([
      withinDailyCap(0, 40),
      withinDailyCap(39, 40),
      withinDailyCap(40, 40),
      withinDailyCap(0, 0),
    ]).toStrictEqual([true, true, false, false]);
  });
});

describe('which consent wins', () => {
  it('applies a change only when there is something to change and nothing newer was said', () => {
    type Case = [Parameters<typeof consentChangeApplies>[0], 'subscribed' | 'withdrawn', Date, boolean];
    const cases: Case[] = [
      [null, 'subscribed', NOW, true],
      [null, 'withdrawn', NOW, false],
      [{ state: 'withdrawn', at: EARLIER }, 'subscribed', NOW, true],
      [{ state: 'subscribed', at: EARLIER }, 'withdrawn', NOW, true],
      [{ state: 'subscribed', at: EARLIER }, 'subscribed', NOW, false],
      // An older event (a late webhook) never undoes a newer choice.
      [{ state: 'subscribed', at: NOW }, 'withdrawn', EARLIER, false],
      [{ state: 'withdrawn', at: NOW }, 'subscribed', EARLIER, false],
      // At the same instant, the withdrawal wins.
      [{ state: 'subscribed', at: NOW }, 'withdrawn', NOW, true],
      [{ state: 'withdrawn', at: NOW }, 'subscribed', NOW, false],
    ];
    expect(cases.map(([current, state, at]) => consentChangeApplies(current, { state, at }))).toStrictEqual(
      cases.map((c) => c[3]),
    );
    expect(CONSENT_STATES).toStrictEqual(['subscribed', 'withdrawn']);
  });
});

describe('the footer', () => {
  it('refuses an IP first, keeps quiet for an address, then stops at the day’s cap', () => {
    expect([
      decide(0, 0, 0),
      decide(9, 2, 39),
      decide(10, 0, 0),
      decide(10, 3, 40),
      decide(0, 3, 0),
      decide(0, 3, 40),
      decide(0, 0, 40),
    ]).toStrictEqual(['send', 'send', 'ip_limited', 'ip_limited', 'quiet', 'quiet', 'over_cap']);
    expect([NEWS_SIGNUPS_PER_IP_HOUR, NEWS_SIGNUPS_PER_ADDRESS_HOUR]).toStrictEqual([10, 3]);
  });

  it('answers the same for a send and for an address it keeps quiet about, whatever the address is', () => {
    expect(
      (['send', 'quiet', 'ip_limited', 'over_cap', 'invalid', 'unavailable'] as const).map((o) =>
        footerAnswer(o),
      ),
    ).toStrictEqual(['sent', 'sent', 'try_tomorrow', 'try_tomorrow', 'invalid', 'unavailable']);
  });
});

describe('what reaches Resend', () => {
  it('sends the address, the bank codes and the setup steps done: nothing else', () => {
    const fields = contactFields({
      email: 'reader@nett.test',
      subscribed: true,
      banks: ['sampath', 'boc', 'sampath', 'genie'],
      setup: ['statement', 'sms'],
    });
    expect(fields).toStrictEqual({
      email: 'reader@nett.test',
      unsubscribed: false,
      properties: { banks: 'boc,genie,sampath', setup: 'sms,statement' },
    });
    expect(Object.keys(fields).toSorted()).toStrictEqual(['email', 'properties', 'unsubscribed']);
    expect(Object.keys(fields.properties).toSorted()).toStrictEqual(['banks', 'setup']);
  });

  it('drops bank codes Nett does not know and steps it does not track', () => {
    expect(
      contactFields({
        email: 'reader@nett.test',
        subscribed: false,
        banks: ['boc', 'not-a-bank', 'BOC', 'Rs 25,000'],
        setup: ['notifications', 'salary', 'picture', 'balance 25000'],
      }),
    ).toStrictEqual({
      email: 'reader@nett.test',
      unsubscribed: true,
      properties: { banks: 'boc', setup: 'picture,notifications' },
    });
    expect(SETUP_STEPS).toStrictEqual(['picture', 'sms', 'statement', 'notifications']);
  });

  it('leaves the properties empty for a footer address', () => {
    expect(
      contactFields({ email: 'reader@nett.test', subscribed: true, banks: [], setup: [] }).properties,
    ).toStrictEqual({ banks: '', setup: '' });
  });
});

function by(confirmedEpoch: string | null, doubtEpoch: string | null): boolean {
  return unsubscribedByPerson({ confirmedEpoch, doubtEpoch });
}

describe('an unsubscribe found at Resend', () => {
  it('is the person’s own when a push claimed after their latest subscribe and Nett’s last unsubscribe confirmed them', () => {
    expect([
      by('7', '7'),
      by('9', '7'),
      by('7', null),
      by('12345678901234567890', '12345678901234567889'),
    ]).toStrictEqual([true, true, true, true]);
  });

  it('may be Nett’s own, or older than their latest subscribe: then they are re-subscribed', () => {
    expect([by(null, null), by(null, '3'), by('6', '7')]).toStrictEqual([false, false, false]);
  });
});

describe('the sync’s plan', () => {
  it('plans nothing, or only changed properties, while what Resend holds is known', () => {
    expect([
      plan(),
      plan({ propertiesChanged: true }),
      plan({ subscribed: false }),
      plan({ subscribed: false, hasContact: false }),
      plan({ subscribed: false, propertiesChanged: true }),
    ]).toStrictEqual(['none', 'properties', 'none', 'none', 'none']);
  });

  it('pushes everything by address whenever it is not known', () => {
    expect([
      plan({ settled: false }),
      plan({ settled: false, subscribed: false }),
      plan({ sameAddress: false }),
      plan({ noOtherContacts: false }),
      plan({ hasContact: false }),
      plan({ settled: false, propertiesChanged: true }),
    ]).toStrictEqual(['full', 'full', 'full', 'full', 'full', 'full']);
  });
});
