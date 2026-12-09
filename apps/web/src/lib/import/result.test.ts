import { describe, expect, it } from 'vitest';
import type { ImportResult, ImportSummary } from '@nett/server/contracts.ts';
import { heldExplanation, summaryLines } from './result.ts';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });
const TODAY = '2026-12-02';

const ZERO: ImportSummary = {
  rows: 0,
  skippedDuplicates: 0,
  beforeStart: 0,
  matchedEstimates: 0,
  created: 0,
  feesSplit: 0,
  feeLines: 0,
  transfersPaired: 0,
  refundsLinked: 0,
  fxReplaced: 0,
  flaggedNeverPosted: 0,
  questionsRaised: 0,
  openingAdjusted: false,
};

function held(partial: Partial<ImportResult>): ImportResult {
  return {
    importId: 'i',
    status: 'held',
    account: { id: 'a', name: 'Sampath Savings' },
    bankCode: 'sampath',
    format: 'sampath-xlsx-v1',
    periodStart: '2026-08-01',
    periodEnd: '2026-11-30',
    opening: LKR(15_000),
    closing: LKR(9_985_000),
    ledgerClosing: null,
    difference: null,
    selfCheck: null,
    heldReason: null,
    summary: null,
    verifiedAsOf: null,
    createdAt: '2026-12-02T09:00:00+05:30',
    ...partial,
  };
}

describe('summaryLines', () => {
  it('leaves out what did not happen', () => {
    expect(summaryLines({ ...ZERO, rows: 3, matchedEstimates: 3 }).map((l) => l.key)).toStrictEqual([
      'rows',
      'matchedEstimates',
    ]);
  });

  it('uses singular and plural correctly', () => {
    const lines = summaryLines({ ...ZERO, rows: 1, feeLines: 2, fxReplaced: 1 });
    expect(lines.map((l) => l.text)).toStrictEqual([
      '1 row checked against the running balance',
      '2 bank fees recorded',
      '1 foreign purchase set to the rupee amount charged',
    ]);
  });

  it('flags what needs the person', () => {
    const lines = summaryLines({ ...ZERO, flaggedNeverPosted: 1, questionsRaised: 2 });
    expect(lines.every((l) => l.attention)).toBe(true);
  });

  it('mentions a first-import opening balance', () => {
    expect(summaryLines({ ...ZERO, openingAdjusted: true }).at(-1)?.text).toBe(
      'Opening balance set from this first statement',
    );
  });
});

describe('heldExplanation', () => {
  it('names the exact row and amounts when a printed balance is wrong', () => {
    const e = heldExplanation(
      held({
        selfCheck: {
          ok: false,
          rowsChecked: 17,
          failure: {
            kind: 'row_balance',
            seq: 17,
            txnDate: '2026-11-12',
            description: 'eCom PAYPAL                    12345678',
            expected: LKR(9_985_000),
            printed: LKR(10_110_000),
            difference: LKR(125_000),
          },
        },
        heldReason: { kind: 'self_check_failed', message: 'x' },
      }),
      TODAY,
    );
    expect(e.title).toBe('Held: Rs 1,250.00 doesn’t add up');
    expect(e.why).toBe(
      'Row 17 (12 Nov, eCom PAYPAL 12345678) prints a balance that the rows above it do not produce.',
    );
    expect(e.facts.map((f) => f.label)).toStrictEqual([
      'The rows above add up to',
      'The statement prints',
      'Difference',
    ]);
  });

  it('explains a gap between statements with the verified date', () => {
    const e = heldExplanation(
      held({
        account: { id: 'a', name: 'ComBank Everyday' },
        heldReason: {
          kind: 'opening_mismatch',
          message: 'x',
          statementOpening: LKR(1_200_000),
          ledgerVerifiedBalance: LKR(1_845_000),
          ledgerVerifiedAsOf: '2026-09-30',
          difference: LKR(-645_000),
        },
      }),
      TODAY,
    );
    expect(e.title).toBe('Held: Rs 6,450.00 doesn’t add up');
    expect(e.facts[1]?.label).toBe('Verified by Nett on 30 Sep');
    expect(e.nextStep).toMatch(/after 30 Sep first/u);
    expect(e.action).toBe('Import the missing statement');
  });

  it('owns a closing mismatch as Nett’s own fault', () => {
    const e = heldExplanation(
      held({
        heldReason: {
          kind: 'closing_mismatch',
          message: 'x',
          statementClosing: LKR(100),
          ledgerClosing: LKR(50),
          difference: LKR(50),
          suspects: ['row 3', 'row 9'],
        },
      }),
      TODAY,
    );
    expect(e.why).toMatch(/Nett’s fault/u);
    expect(e.facts.map((f) => f.value)).toContain('row 3');
    expect(e.facts.map((f) => f.value)).toContain('row 9');
  });

  it.each([
    [
      {
        kind: 'older_than_verified',
        message: 'x',
        verifiedAsOf: '2026-11-30',
        lastRowDate: '2026-10-31',
      } as const,
      'Held: already verified',
    ],
    [
      { kind: 'unknown_account', message: 'x', accountRef: '8000000009' } as const,
      'Held: account not set up yet',
    ],
    [{ kind: 'currency_mismatch', message: 'x' } as const, 'Held: different currency'],
    [{ kind: 'bank_feed_overlap', message: 'x' } as const, 'Held: doesn’t match the bank feed'],
  ])('has a plain title for %j', (heldReason, title) => {
    const e = heldExplanation(held({ heldReason }), TODAY);
    expect(e.title).toBe(title);
    expect(e.amount).toBeNull();
  });

  it('says a bank feed overlap is not a broken file, and what to check before importing again', () => {
    const e = heldExplanation(held({ heldReason: { kind: 'bank_feed_overlap', message: 'x' } }), TODAY);
    expect(e.why).toContain('bank feed');
    expect(e.why).toContain('Sampath Savings');
    expect(e.nextStep).toContain('Void any that this statement doesn’t show');
    expect(e.nextStep).not.toContain('Download');
  });

  it('includes the account number when it is unknown', () => {
    const e = heldExplanation(
      held({ heldReason: { kind: 'unknown_account', message: 'x', accountRef: '8000000009' } }),
      TODAY,
    );
    expect(e.why).toContain('8000000009');
  });

  it('asks which account when the file names none, with words installed apps show too', () => {
    const message =
      'This statement doesn’t say which account it is for. Import it again and choose the account.';
    const e = heldExplanation(held({ heldReason: { kind: 'account_not_named', message } }), TODAY);
    expect(e).toMatchObject({
      title: 'Held: which account is this?',
      why: message,
      action: 'Import and choose the account',
      relearn: false,
    });
  });

  it('explains a learned layout’s failed check with the row and difference, never blaming the bank', () => {
    const e = heldExplanation(
      held({
        selfCheck: {
          ok: false,
          rowsChecked: 4,
          failure: {
            kind: 'row_balance',
            seq: 0,
            txnDate: '2026-11-02',
            description: 'SAMPLE GROCER COLOMBO',
            expected: LKR(2_625_000),
            printed: LKR(2_375_000),
            difference: LKR(-250_000),
          },
        },
        heldReason: {
          kind: 'format_check_failed',
          message: 'Row 9 (2026-11-02, SAMPLE GROCER COLOMBO) doesn’t add up.',
          check: 'balance_chain',
          line: 9,
        },
      }),
      TODAY,
    );
    expect(e.title).toBe('Held: Rs 2,500.00 doesn’t add up');
    expect(e.why).toBe('Row 9 (2026-11-02, SAMPLE GROCER COLOMBO) doesn’t add up.');
    expect(e.facts.map((f) => f.label)).toStrictEqual([
      'The rows above add up to',
      'The statement prints',
      'Difference',
    ]);
    expect(e.nextStep).toContain('Look at row 9 of the file');
    expect(e.relearn).toBe(true);
  });

  it('explains a learned layout’s check without numbers in plain words', () => {
    const e = heldExplanation(
      held({
        heldReason: {
          kind: 'format_check_failed',
          message: 'This file prints no balances, so Nett can’t check that its rows add up.',
          check: 'unverifiable',
          line: null,
        },
      }),
      TODAY,
    );
    expect(e).toMatchObject({ title: 'Held: this file doesn’t check out', amount: null, facts: [] });
    expect(e.nextStep).toContain('Check the file.');
  });
});
