import { describe, expect, it } from 'vitest';
import type { AccountSummary, AccountVerification } from '@nett/server/contracts.ts';
import { accountRowView } from './account-row';
import type { InvestmentView } from './investments';

const TODAY = '2026-12-02';
const LKR = (minor: number) => ({ minor, currency: 'LKR' });

function verification(partial: Partial<AccountVerification>): AccountVerification {
  return {
    verifiedAsOf: null,
    verifiedBalance: null,
    pendingCount: 0,
    estimatedSince: null,
    balanceKnown: true,
    ...partial,
  };
}

function place(partial: Partial<AccountSummary>): AccountSummary {
  return {
    id: 'place',
    kind: 'bank',
    name: 'Sample Everyday',
    currency: 'LKR',
    bankCode: null,
    numberMasked: '••0001',
    systemRole: null,
    isSpendable: true,
    icon: null,
    archived: false,
    balances: [LKR(4_218_050)],
    verification: verification({ verifiedAsOf: '2026-11-30' }),
    lastCountedOn: null,
    valueAsOf: null,
    ...partial,
  };
}

const SMS_ONLY = place({
  balances: [LKR(-452_000)],
  verification: verification({ pendingCount: 3, estimatedSince: '2026-11-13', balanceKnown: false }),
});

describe('accountRowView', () => {
  it('marks a balance no statement anchors as unknown, with no statement chip (N6)', () => {
    const view = accountRowView(SMS_ONLY, undefined, TODAY);
    expect(view.known).toBe(false);
    expect(view.chips).toStrictEqual([]);
    expect(view.detail).toBe('Bank account ••0001');
  });

  it('keeps a known balance with its statement chip', () => {
    const view = accountRowView(place({}), undefined, TODAY);
    expect(view.known).toBe(true);
    expect(view.chips).toStrictEqual([{ kind: 'verified', label: 'Verified to 30 Nov' }]);
  });

  it('says nothing under a name the detail would repeat ("Cash" named "Cash")', () => {
    const cash = place({ kind: 'cash', name: 'Cash', numberMasked: null, verification: null });
    expect(accountRowView(cash, undefined, TODAY).detail).toBeNull();
  });

  it('shows an investment by its value and its holding, not its ledger cost (D-038)', () => {
    const investment: InvestmentView = {
      value: [LKR(15_420_000)],
      holdingKind: 'mmf',
      label: 'Money market fund',
      maturesOn: null,
    };
    const mmf = place({ kind: 'investment', verification: null, balances: [LKR(15_000_000)] });
    const view = accountRowView(mmf, investment, TODAY);
    expect(view.shown.balances).toStrictEqual([LKR(15_420_000)]);
    expect(view.detail).toBe('Money market fund');
  });
});
