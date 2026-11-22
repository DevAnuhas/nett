/**
 * Review probe (security/money review): a later export that only adds rows on the day the place
 * is already verified to (an export taken mid-day, then again in the evening) is held as
 * "older_than_verified", although it continues the verified balance exactly. Sampath derives the
 * period end (and so the checkpoint date) from the last row, so this is the normal mid-day case.
 */
import { describe, expect, it } from 'vitest';
import { planImport } from '../../src/reconcile/import-plan.ts';
import type { ImportPlan } from '../../src/reconcile/import-types.ts';
import { importInput, statement } from '../reconcile/fixtures.ts';

function outcome(plan: ImportPlan): string {
  return plan.status === 'held' ? plan.hold.kind : plan.status;
}

describe('review: same-day continuation after a checkpoint', () => {
  it('reconciles new rows dated on the checkpoint day that continue the verified balance', () => {
    // Morning export ended at 9,900,000 on 30 Nov (checkpoint 30 Nov). Evening export: the morning
    // row again (a duplicate prefix), then one new row the same day.
    const st = statement(
      10_000_000,
      [
        { date: '2026-11-30', desc: 'PURCHASE SAMPLE CAFE', amount: -100_000 },
        { date: '2026-11-30', desc: 'PURCHASE SAMPLE MART', amount: -50_000 },
      ],
      { periodStart: '2026-11-30', periodEnd: '2026-11-30' },
    );
    const fingerprints = st.rows.map((r) => `fp-${r.seq}`);
    const plan = planImport(
      importInput(st, {
        fingerprints,
        existingFingerprints: new Set(['fp-0']),
        ledger: {
          hasReconciled: true,
          clearedTotal: 9_900_000,
          latestCheckpoint: { asOf: '2026-11-30', balance: 9_900_000 },
        },
      }),
    );
    expect(outcome(plan)).toBe('reconciled');
  });
});
