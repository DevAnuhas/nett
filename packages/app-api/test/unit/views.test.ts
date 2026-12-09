/**
 * The pure part of GET /v1/accounts (docs/ios/ARCHITECTURE.md §4.3 AccountsView): the named
 * places MCP get_balances lists, each with its system role so the app can hide the "we don't know
 * yet" ones from pickers as the web does. Synthetic places only.
 */
import { describe, expect, it } from 'vitest';
import type { AccountSummary, ProfileView, QuestionGroup, ReviewQueue, SafeToSpend } from '@nett/server';
import {
  namedPlaces,
  profileWithoutAi,
  queueWithoutAi,
  safeToSpendForInstalledApp,
} from '../../src/views.ts';

function place(
  partial: Pick<AccountSummary, 'id' | 'kind' | 'name'> & Partial<AccountSummary>,
): AccountSummary {
  return {
    currency: null,
    bankCode: null,
    numberMasked: null,
    systemRole: null,
    isSpendable: false,
    icon: null,
    archived: false,
    balances: [],
    verification: null,
    lastCountedOn: null,
    valueAsOf: null,
    ...partial,
  };
}

/** A fresh list on every call: categories, income, people and places that are none of those. */
function places(): AccountSummary[] {
  return [
    place({ id: 'c1', kind: 'expense', name: 'Groceries' }),
    place({ id: 'c2', kind: 'expense', name: 'Uncategorised', systemRole: 'uncategorised' }),
    place({ id: 'c3', kind: 'expense', name: 'Cash, untracked', systemRole: 'cash_untracked' }),
    place({ id: 'c4', kind: 'expense', name: 'Bank fees', systemRole: 'bank_fees' }),
    place({ id: 'c5', kind: 'expense', name: 'Old hobby', archived: true }),
    place({ id: 'i1', kind: 'income', name: 'Salary' }),
    place({ id: 'i2', kind: 'income', name: 'Interest', systemRole: 'interest' }),
    place({ id: 'p1', kind: 'person', name: 'Sample Person' }),
    place({ id: 'p2', kind: 'person', name: 'Gone Person', archived: true }),
    place({ id: 'b1', kind: 'bank', name: 'Sample savings' }),
    place({ id: 'k1', kind: 'cash', name: 'Cash', systemRole: 'cash_wallet' }),
    place({ id: 'x1', kind: 'clearing', name: 'Unidentified money', systemRole: 'unidentified' }),
  ];
}

describe('namedPlaces', () => {
  it('gives every category, income source and person its system role (null for the owner’s own)', () => {
    expect(namedPlaces(places())).toStrictEqual({
      categories: [
        { id: 'c1', name: 'Groceries', systemRole: null },
        { id: 'c2', name: 'Uncategorised', systemRole: 'uncategorised' },
        { id: 'c3', name: 'Cash, untracked', systemRole: 'cash_untracked' },
        { id: 'c4', name: 'Bank fees', systemRole: 'bank_fees' },
      ],
      incomeSources: [
        { id: 'i1', name: 'Salary', systemRole: null },
        { id: 'i2', name: 'Interest', systemRole: 'interest' },
      ],
      people: [{ id: 'p1', name: 'Sample Person', systemRole: null }],
    });
  });

  it('keeps the order it is given (listAccounts order, as MCP get_balances)', () => {
    const reversed = namedPlaces(places().toReversed());
    expect(reversed.categories.map((c) => c.id)).toStrictEqual(['c4', 'c3', 'c2', 'c1']);
  });

  it('drops archived places and every kind that is not a category, income source or person', () => {
    const named = namedPlaces(places());
    const ids = [...named.categories, ...named.incomeSources, ...named.people].map((p) => p.id);
    expect(ids).not.toContain('c5');
    expect(ids).not.toContain('p2');
    expect(ids.filter((id) => ['b1', 'k1', 'x1'].includes(id))).toStrictEqual([]);
  });

  it('lists nothing when there are no places', () => {
    expect(namedPlaces([])).toStrictEqual({ categories: [], incomeSources: [], people: [] });
  });
});

/** A synthetic profile with every AI field set, so a field the strip misses would show. */
function profileWithAi(): ProfileView {
  return {
    userId: '0b3f1c2e-0000-4000-8000-000000000001',
    email: 'someone@example.com',
    displayName: 'Sample Person',
    baseCurrency: 'LKR',
    timeZone: 'Asia/Colombo',
    pushThresholdMajor: 10_000,
    digestHour: 20,
    cashCheckWeekday: 0,
    onboarding: {
      accountsDone: true,
      shortcutDone: false,
      firstImportDone: false,
      agentDone: false,
      dismissed: false,
      continued: { accountsDone: true, shortcutDone: false, firstImportDone: false, agentDone: false },
    },
    isDemo: false,
    trackFrom: null,
    aiEnabled: true,
    aiConsent: { version: '2026-12-05-draft', at: '2026-12-05T04:30:00.000Z' },
    aiConsented: true,
    aiDisclosureVersion: '2026-12-05-draft',
  };
}

// Until the iPhone's wrapper turns them on, the app API's /v1/me carries none of the AI fields (D-121).
describe('profileWithoutAi', () => {
  it('drops every AI field and keeps everything else', () => {
    const profile = profileWithAi();
    const stripped = profileWithoutAi(profile);
    const aiKeys = new Set(['aiEnabled', 'aiConsent', 'aiConsented', 'aiDisclosureVersion']);
    expect(Object.keys(stripped).filter((key) => aiKeys.has(key))).toStrictEqual([]);
    expect(Object.keys(stripped).toSorted()).toStrictEqual(
      Object.keys(profile)
        .filter((key) => !aiKeys.has(key))
        .toSorted(),
    );
  });
});

describe('queueWithoutAi', () => {
  it('preserves the legacy group shape even when the representative has a remembered split', () => {
    const group: Omit<QuestionGroup, 'ai'> = {
      key: 'SAMPLE HOSTING',
      label: 'Sample Hosting',
      kind: 'categorize',
      count: 2,
      total: { minor: 2400, currency: 'LKR' },
      firstDate: '2026-10-01',
      lastDate: '2026-11-01',
      options: [{ id: 'other', label: 'Something else', action: { type: 'something_else' }, rulable: false }],
      bestOptionId: 'other',
      representativeQuestionId: 'sample-question',
      sample: [],
    };
    const queue: ReviewQueue = {
      progress: { taught: 0, total: 1 },
      singles: [],
      groups: [
        {
          ...group,
          ai: {
            provenance: 'none',
            preselectedOptionId: null,
            proposal: {
              proposalId: 'sample-proposal',
              version: 1,
              factId: 'sample-fact',
              fact: 'Split Sample Hosting with Sample Ama.',
              preview: [],
            },
          },
        },
      ],
    };
    expect(queueWithoutAi(queue)).toStrictEqual({ ...queue, groups: [group] });
    expect(queue.groups[0]?.ai?.proposal?.fact).toBe('Split Sample Hosting with Sample Ama.');
  });
});

const LKR = (minor: number) => ({ minor, currency: 'LKR' });

function payday(): SafeToSpend {
  return {
    today: LKR(456_500),
    overBy: null,
    cycle: {
      id: 'c1',
      startsOn: '2026-11-25',
      endsOn: '2026-12-24',
      daysLeft: 23,
      income: LKR(25_000_000),
      savings: { proposed: LKR(5_000_000), status: 'proposed' },
      reserved: LKR(4_000_000),
      spentPersonal: LKR(2_100_000),
      spentToday: LKR(100_000),
      remaining: LKR(12_700_000),
    },
    provisional: false,
    spendableBalance: LKR(49_900_000),
    explanation: 'Sample explanation.',
    state: 'normal',
    upcomingBills: LKR(1_200_000),
  };
}

function noPayday(spendableMinor: number): SafeToSpend {
  return {
    today: LKR(0),
    overBy: null,
    cycle: null,
    provisional: true,
    spendableBalance: LKR(spendableMinor),
    explanation: 'No payday seen yet.',
    state: 'no_payday',
    upcomingBills: LKR(0),
  };
}

describe('safeToSpendForInstalledApp', () => {
  it('sends the wire installed builds decode: the fields added by D-129 are left out', () => {
    const { state: _state, upcomingBills: _bills, ...legacy } = payday();
    expect(safeToSpendForInstalledApp(payday())).toStrictEqual(legacy);
  });

  it('keeps the installed build’s 30-day share before a payday, never a bare Rs 0', () => {
    // Installed builds show `today` under "Rs 30,000 to spend · no payday yet" and explain it as
    // "Shared over 30 days until Nett sees a payday." Whole rupees, cut down, like every figure.
    expect(safeToSpendForInstalledApp(noPayday(3_000_099)).today).toStrictEqual(LKR(100_000));
  });

  it('shows zero, not a negative share, when cards owe more than the spending accounts hold', () => {
    expect(safeToSpendForInstalledApp(noPayday(-3_000_000)).today).toStrictEqual(LKR(0));
  });
});
