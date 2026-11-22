/** Import planner: holds, overlap, chronology, opening continuity (ARCHITECTURE.md §5.2 steps 3-6). */
import { describe, expect, it } from 'vitest';
import { planImport } from '../../src/reconcile/import-plan.ts';
import type { HeldPlan, ImportPlan, ReconciledPlan } from '../../src/reconcile/import-types.ts';
import { BANK, estimate, importInput, statement } from './fixtures.ts';

function heldOf(plan: ImportPlan): HeldPlan {
  if (plan.status !== 'held') throw new Error(`expected held, got ${plan.status}`);
  return plan;
}
function okOf(plan: ImportPlan): ReconciledPlan {
  if (plan.status !== 'reconciled') throw new Error(`expected reconciled: ${JSON.stringify(plan.hold)}`);
  return plan;
}

const nov = statement(1_200_000, [
  { date: '2026-11-03', desc: 'PURCHASE   SAMPLE FOOD APP', amount: -100_000 },
  { date: '2026-11-03', desc: 'PURCHASE   SAMPLE SUPERMARKET', amount: -50_000, valueDate: '2026-10-30' },
  { date: '2026-11-20', desc: 'K PERERA', amount: 8_000_000 },
]);

describe('self-consistency (step 3)', () => {
  it('holds on the first row whose printed balance is off, with the difference', () => {
    const broken = structuredClone(nov);
    broken.rows[1]!.balance = 1_060_000; // expected 1,050,000
    const plan = heldOf(planImport(importInput(broken)));
    expect(plan.hold.kind).toBe('self_check_failed');
    expect(plan.selfCheck.failure).toStrictEqual({
      kind: 'row_balance',
      seq: 1,
      txnDate: '2026-11-03',
      description: 'PURCHASE   SAMPLE SUPERMARKET',
      expected: 1_050_000,
      printed: 1_060_000,
      difference: 10_000,
    });
    expect(plan.hold.message).toContain('Row 2');
  });

  it('holds when the rows do not reach the closing balance', () => {
    const plan = heldOf(planImport(importInput({ ...nov, closing: nov.closing + 1 })));
    expect(plan.selfCheck.failure).toStrictEqual({
      kind: 'closing',
      expected: nov.closing,
      printed: nov.closing + 1,
      difference: 1,
    });
  });

  it('skips rows without a printed balance but still checks the closing', () => {
    const st = statement(0, [
      { date: '2026-11-01', desc: 'A', amount: 100, noBalance: true },
      { date: '2026-11-02', desc: 'B', amount: 200 },
    ]);
    expect(okOf(planImport(importInput(st))).selfCheck).toStrictEqual({ ok: true, rowsChecked: 2 });
  });

  it('holds on a currency mismatch', () => {
    const plan = heldOf(planImport(importInput({ ...nov, currency: 'USD' })));
    expect(plan.hold.kind).toBe('currency_mismatch');
  });
});

describe('overlap (step 4)', () => {
  it('skips a duplicate prefix and opens at the last skipped balance', () => {
    const input = importInput(nov, {
      existingFingerprints: new Set(['fp-0-2026-11-03--100000']),
      ledger: {
        hasReconciled: true,
        clearedTotal: 1_100_000,
        latestCheckpoint: { asOf: '2026-11-03', balance: 1_100_000 },
      },
    });
    const plan = okOf(planImport(input));
    expect(plan.counts.skippedDuplicates).toBe(1);
    expect(plan.rows.map((r) => r.seq)).toStrictEqual([1, 2]);
    expect(plan.expectedClearedTotal).toBe(nov.closing);
  });

  it('holds when a duplicate follows a new row', () => {
    const plan = heldOf(
      planImport(importInput(nov, { existingFingerprints: new Set(['fp-2-2026-11-20-8000000']) })),
    );
    expect(plan.hold).toMatchObject({ kind: 'self_check_failed', failure: null });
    expect(plan.hold.message).toContain('not contiguous');
  });

  it('reconciles with nothing new when every row was imported', () => {
    const plan = okOf(
      planImport(
        importInput(nov, {
          existingFingerprints: new Set(nov.rows.map((r) => `fp-${r.seq}-${r.txnDate}-${r.amount}`)),
          ledger: {
            hasReconciled: true,
            clearedTotal: nov.closing,
            latestCheckpoint: { asOf: '2026-11-30', balance: nov.closing },
          },
        }),
      ),
    );
    expect(plan.rows).toStrictEqual([]);
    expect(plan.created).toStrictEqual([]);
    expect(plan.counts.skippedDuplicates).toBe(3);
  });
});

describe('chronology and opening continuity (steps 5-6)', () => {
  it('holds a file older than verified history', () => {
    const plan = heldOf(
      planImport(
        importInput(nov, {
          ledger: {
            hasReconciled: true,
            clearedTotal: 1_200_000,
            latestCheckpoint: { asOf: '2026-12-31', balance: 5 },
          },
        }),
      ),
    );
    expect(plan.hold).toMatchObject({
      kind: 'older_than_verified',
      verifiedAsOf: '2026-12-31',
      lastRowDate: '2026-11-20',
    });
  });

  it('holds a same-day file that does not continue the verified balance (rows on the checkpoint day)', () => {
    const sameDay = statement(
      10_000_000,
      [{ date: '2026-11-30', desc: 'PURCHASE SAMPLE MART', amount: -50_000 }],
      {
        periodStart: '2026-11-30',
        periodEnd: '2026-11-30',
      },
    );
    const plan = heldOf(
      planImport(
        importInput(sameDay, {
          ledger: {
            hasReconciled: true,
            clearedTotal: 9_900_000,
            latestCheckpoint: { asOf: '2026-11-30', balance: 9_900_000 },
          },
        }),
      ),
    );
    expect(plan.hold).toMatchObject({ kind: 'opening_mismatch', difference: 100_000 });
  });

  it('holds when the opening does not continue the verified balance, with the difference', () => {
    const plan = heldOf(
      planImport(
        importInput(nov, {
          ledger: {
            hasReconciled: true,
            clearedTotal: 1_000_000,
            latestCheckpoint: { asOf: '2026-10-31', balance: 1_000_000 },
          },
        }),
      ),
    );
    expect(plan.hold).toMatchObject({
      kind: 'opening_mismatch',
      statementOpening: 1_200_000,
      ledgerVerifiedBalance: 1_000_000,
      ledgerVerifiedAsOf: '2026-10-31',
      difference: 200_000,
    });
  });

  it('first import plugs the opening balance as of the day before the period', () => {
    const plan = okOf(planImport(importInput(nov)));
    expect(plan.opening?.clearedOn).toBe('2026-10-31');
    expect(plan.opening?.plug?.lines.map((l) => l.amount)).toStrictEqual([1_200_000, -1_200_000]);
    expect(plan.counts.openingAdjusted).toBe(true);
    expect(plan.checkpoint).toStrictEqual({ asOf: '2026-11-30', balance: nov.closing });
  });

  it('first import folds unmatched pre-period estimates and voids typed starting balances', () => {
    const early = estimate({
      amount: -30_000,
      purchaseDate: '2026-10-25',
      merchant: 'OLD SHOP',
      description: 'OLD SHOP',
    });
    const typed = estimate({
      amount: 999_900,
      purchaseDate: '2026-10-01',
      kind: 'opening_balance',
      merchant: null,
    });
    const plan = okOf(
      planImport(importInput(nov, { pending: [early, typed], startingBalanceTxnIds: [typed.transactionId] })),
    );
    expect(plan.opening).toMatchObject({
      foldLineIds: [early.lineId],
      foldTxnIds: [early.transactionId],
      voidTxnIds: [typed.transactionId],
    });
    expect(plan.opening?.plug?.lines[0]?.amount).toBe(1_230_000);
    expect(plan.expectedClearedTotal).toBe(nov.closing);
  });

  it('a later import must start exactly at the verified balance', () => {
    const dec = statement(9_050_000, [{ date: '2026-12-02', desc: 'INTEREST', amount: 1000 }], {
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
    });
    const plan = okOf(
      planImport(
        importInput(dec, {
          ledger: {
            hasReconciled: true,
            clearedTotal: 9_050_000,
            latestCheckpoint: { asOf: '2026-11-30', balance: 9_050_000 },
          },
          pending: [estimate({ amount: -5000, purchaseDate: '2026-11-29', accountId: BANK })],
        }),
      ),
    );
    expect(plan.opening).toBeNull();
    expect(plan.expectedClearedTotal).toBe(9_051_000);
  });
});
