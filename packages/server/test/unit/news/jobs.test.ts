/**
 * The pure parts of the news jobs and the follow-up rules (news/jobs.ts, jobs/followups.ts): the
 * backoff, a `resend_contact` subject, and when the day's cap opens again.
 */
import { describe, expect, it } from 'vitest';
import { FOLLOWUP_GIVE_UP_AFTER_MS, backoffMs } from '../../../src/jobs/followups.ts';
import { nextUtcDay, readContactSubject } from '../../../src/news/jobs.ts';

const HOUR = 3_600_000;

describe('backoffMs', () => {
  it('waits 1, 2, 4, 8, 16 hours, then a day, and never less than the vendor asked', () => {
    expect([1, 2, 3, 4, 5, 6, 9].map((n) => backoffMs(n, null) / HOUR)).toStrictEqual([
      1, 2, 4, 8, 16, 24, 24,
    ]);
    expect([backoffMs(1, 3 * HOUR), backoffMs(3, HOUR), backoffMs(0, null)]).toStrictEqual([
      3 * HOUR,
      4 * HOUR,
      HOUR,
    ]);
    expect(FOLLOWUP_GIVE_UP_AFTER_MS).toBe(7 * 24 * HOUR);
  });
});

describe('readContactSubject', () => {
  it('reads `<owner id>:<contact id>` and nothing else', () => {
    const owner = '0d6c8e1a-2b3c-4d5e-8f90-1a2b3c4d5e6f';
    expect(
      [
        `${owner}:c0ffee00-0000-4000-8000-000000000001`,
        `${owner}:contact-1`,
        owner,
        `${owner}:`,
        `:contact-1`,
        `${owner.toUpperCase()}:contact-1`,
        `${owner}:has space`,
        `${owner}:a:b`,
        `contact-${owner}`,
      ].map((s) => readContactSubject(s)),
    ).toStrictEqual([
      { ownerId: owner, contactId: 'c0ffee00-0000-4000-8000-000000000001' },
      { ownerId: owner, contactId: 'contact-1' },
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });
});

describe('nextUtcDay', () => {
  it('is the next midnight UTC, also across a month and a year', () => {
    expect(
      [
        '2026-12-10T23:59:59.999Z',
        '2026-12-10T00:00:00.000Z',
        '2026-12-31T12:00:00.000Z',
        '2028-02-28T05:00:00.000Z',
      ].map((t) => nextUtcDay(new Date(t)).toISOString()),
    ).toStrictEqual([
      '2026-12-11T00:00:00.000Z',
      '2026-12-11T00:00:00.000Z',
      '2027-01-01T00:00:00.000Z',
      '2028-02-29T00:00:00.000Z',
    ]);
  });
});
