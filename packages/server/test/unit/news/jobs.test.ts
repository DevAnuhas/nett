/**
 * The pure parts of the news jobs (news/jobs.ts): a `resend_contact` subject, and when the day's cap
 * opens again.
 */
import { describe, expect, it } from 'vitest';
import { nextUtcDay, readContactSubject } from '../../../src/news/jobs.ts';

describe('readContactSubject', () => {
  it('reads `<owner id>:<contact id>` or `<owner id>:<address>`, the owner in lowercase, and nothing else', () => {
    const owner = '0d6c8e1a-2b3c-4d5e-8f90-1a2b3c4d5e6f';
    expect(
      [
        `${owner}:c0ffee00-0000-4000-8000-000000000001`,
        `${owner}:contact-1`,
        `${owner}:reader@nett.test`,
        owner,
        `${owner}:`,
        `:contact-1`,
        `${owner.toUpperCase()}:contact-1`,
        `${owner}:has space`,
        `${owner}:a:b`,
        `contact-${owner}`,
        // An address the database would never write: in capitals, with two `@`, or too long.
        `${owner}:Reader@nett.test`,
        `${owner}:a@b@nett.test`,
        `${owner}:${'a'.repeat(250)}@nett.test`,
      ].map((s) => readContactSubject(s)),
    ).toStrictEqual([
      { ownerId: owner, target: { contactId: 'c0ffee00-0000-4000-8000-000000000001' } },
      { ownerId: owner, target: { contactId: 'contact-1' } },
      { ownerId: owner, target: { email: 'reader@nett.test' } },
      null,
      null,
      null,
      // An owner id in capitals is read in lowercase, as the database writes it.
      { ownerId: owner, target: { contactId: 'contact-1' } },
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
