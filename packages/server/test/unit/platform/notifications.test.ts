import { assert, property, string } from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isInAppPath, maskAccountNumbers } from '../../../src/notify.ts';
import {
  MAX_PUSH_PAYLOAD_BYTES,
  digestNotification,
  importNotification,
  paydayNotification,
  questionNotification,
  shortDate,
  toPushPayload,
} from '../../../src/platform/notifications.ts';

describe('maskAccountNumbers', () => {
  it('keeps the last four digits of account and card numbers', () => {
    expect(maskAccountNumbers('Credit to 8000000001 from 100000000001')).toBe(
      'Credit to ••••0001 from ••••0001',
    );
    expect(maskAccountNumbers('Card 4111 1111 1111 1234 used')).toBe('Card ••••1234 used');
  });

  it('leaves formatted amounts, dates and short numbers alone', () => {
    const text = 'Rs 15,000.00 on 2026-11-17 at 20:57, card #1234, ref 99999';
    expect(maskAccountNumbers(text)).toBe(text);
  });

  it('never leaves a run of 8 digits behind', () => {
    assert(
      property(string(), (s) => {
        expect(maskAccountNumbers(s)).not.toMatch(/\d{8}/u);
      }),
    );
  });
});

describe('isInAppPath', () => {
  it('accepts app paths and refuses anything that could leave the app', () => {
    const verdicts = [
      '/questions?q=abc',
      '/',
      '/timeline?t=1',
      '//evil.test',
      String.raw`/\evil.test`,
      'https://evil.test',
      'questions',
      '/a b',
      '/x\u0000',
    ].map((u) => isInAppPath(u));
    expect(verdicts).toStrictEqual([true, true, true, false, false, false, false, false, false]);
  });
});

describe('notification builders', () => {
  it('builds question, digest and payday notifications', () => {
    expect(
      questionNotification({ id: 'q1', prompt: 'Rs 850.00 at SAMPLE CAFE on 17 Nov. What was it?' }),
    ).toStrictEqual({
      kind: 'question',
      title: 'Nett has a question',
      body: 'Rs 850.00 at SAMPLE CAFE on 17 Nov. What was it?',
      url: '/questions?q=q1',
      dedupeKey: 'question:q1',
    });
    expect(digestNotification({ localDate: '2026-12-02', open: 0, urgent: 0 })).toBeNull();
    expect(digestNotification({ localDate: '2026-12-02', open: 3, urgent: 1 })).toMatchObject({
      body: '3 questions are waiting. About a minute to clear. 1 needs you soon.',
      dedupeKey: 'digest:2026-12-02',
    });
    expect(
      paydayNotification({
        cycleId: 'c1',
        questionId: 'q2',
        income: { minor: 25_000_000, currency: 'LKR' },
        proposedSavings: { minor: 5_000_000, currency: 'LKR' },
      }).body,
    ).toBe('Rs 250,000.00 landed. Move Rs 50,000.00 to savings first?');
  });

  it('describes held and reconciled imports, and stays quiet for duplicates', () => {
    const base = {
      importId: 'i1',
      account: { id: 'a1', name: 'Sample Bank' },
      bankCode: 'combank',
      format: 'combank-csv-v1',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      opening: null,
      closing: null,
      ledgerClosing: null,
      difference: null,
      selfCheck: null,
      summary: null,
      createdAt: '2026-12-01T00:00:00Z',
    };
    expect(
      importNotification({ ...base, status: 'reconciled', heldReason: null, verifiedAsOf: '2026-11-30' })
        ?.title,
    ).toBe('Sample Bank: reconciled to the cent');
    expect(
      importNotification({
        ...base,
        status: 'held',
        verifiedAsOf: null,
        heldReason: { kind: 'self_check_failed', message: 'Row 3 does not add up.' },
      })?.body,
    ).toBe('Nothing was applied. Row 3 does not add up.');
    expect(
      importNotification({ ...base, status: 'duplicate_file', heldReason: null, verifiedAsOf: null }),
    ).toBeNull();
  });

  it('formats short dates', () => {
    expect(['2026-12-12', '2026-01-01'].map((d) => shortDate(d))).toStrictEqual(['12 Dec', '1 Jan']);
  });
});

describe('toPushPayload', () => {
  it('carries title, body, url and a tag that replaces digests', () => {
    expect(
      JSON.parse(toPushPayload({ id: 'n1', kind: 'digest', title: 'T', body: 'B', url: '/questions' })),
    ).toStrictEqual({
      title: 'T',
      body: 'B',
      url: '/questions',
      tag: 'digest',
      notificationId: 'n1',
    });
  });

  it('stays under the push size limit and masks numbers', () => {
    const text = toPushPayload({
      id: 'n2',
      kind: 'question',
      title: 'To 8000000001',
      body: 'ü'.repeat(5000),
      url: '/q',
    });
    expect(new TextEncoder().encode(text).byteLength).toBeLessThanOrEqual(MAX_PUSH_PAYLOAD_BYTES);
    expect(text).not.toContain('8000000001');
  });
});
