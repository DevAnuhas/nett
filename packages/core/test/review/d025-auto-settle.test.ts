/**
 * Review probe (security/money review): D-025 / ARCHITECTURE §5.1, §5.5 say an exact-amount match
 * on what a person owes is only the best guess of a question; only a payee alias settles a person
 * automatically. Both planners still settle silently.
 */
import { describe, expect, it } from 'vitest';
import { planImport } from '../../src/reconcile/import-plan.ts';
import { planSms } from '../../src/reconcile/sms-plan.ts';
import type { ImportPlan, ReconciledPlan } from '../../src/reconcile/import-types.ts';
import type { ActionableSms, SmsPlan, SmsPlanInput } from '../../src/reconcile/sms-types.ts';
import type { RowClass } from '../../src/types.ts';
import { BANK, context, importInput, statement } from '../reconcile/fixtures.ts';

const KAMAL = { id: 'p-kamal', name: 'Kamal', payeePatterns: ['KAMAL'], owedMinor: 500_000 };

function created(plan: SmsPlan): Extract<SmsPlan, { kind: 'create' }> {
  if (plan.kind !== 'create') throw new Error(`expected create, got ${plan.kind}`);
  return plan;
}

function reconciled(plan: ImportPlan): ReconciledPlan {
  if (plan.status !== 'reconciled') throw new Error(`expected reconciled, got ${plan.status}`);
  return plan;
}

describe('review: D-025, no automatic settlement without a payee alias', () => {
  it('an SMS credit of exactly what one person owes is not booked to that person', () => {
    const credit: ActionableSms = {
      type: 'account_credit',
      account: { kind: 'account_number', value: '8000000001' },
      amount: { minor: 500_000, currency: 'LKR' },
      occurredAt: '2026-11-21T20:57:00+05:30',
      channel: 'DIGITAL BANKING DIVISION',
    };
    const input: SmsPlanInput = {
      parsed: credit,
      bankCode: 'combank',
      bankName: 'ComBank',
      receivedAt: '2026-11-21T20:58:00+05:30',
      timeZone: 'Asia/Colombo',
      originalId: 'orig-1',
      place: { id: BANK, name: 'ComBank', kind: 'bank', currency: 'LKR', bankCode: 'combank' },
      routeCandidates: [{ id: BANK, name: 'ComBank' }],
      fxRatePpm: 346_000_000,
      joinCandidates: [],
      clearing: [],
      openAuths: [],
      recentPurchases: [],
      recentDeclines: [],
      context: context({ people: [KAMAL] }),
    };
    const plan = created(planSms(input));
    const counter = plan.txn.draft.lines[1]?.place;
    expect(counter).toStrictEqual({ by: 'role', role: 'unidentified' });
    expect(plan.txn.questions).toHaveLength(1);
  });

  it('a statement credit that names nobody is not booked to the one person owed that amount', () => {
    const cls: RowClass = { kind: 'transfer', counterparty: 'CEFT 1234567' };
    const st = statement(10_000_000, [{ date: '2026-11-10', desc: 'CEFT 1234567', amount: 500_000 }]);
    const plan = reconciled(
      planImport(
        importInput(st, {
          ledger: {
            hasReconciled: true,
            clearedTotal: 10_000_000,
            latestCheckpoint: { asOf: '2026-10-31', balance: 10_000_000 },
          },
          rowClasses: [cls],
          context: context({ people: [KAMAL] }),
        }),
      ),
    );
    const counter = plan.created[0]?.draft.lines[1]?.place;
    expect(counter).toStrictEqual({ by: 'role', role: 'unidentified' });
    expect(plan.created[0]?.questions).toHaveLength(1);
  });
});
