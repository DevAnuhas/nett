/** Builders for planner tests: synthetic statements, estimates and contexts. */
import type { ParsedStatement, RowClass, StatementRow } from '../../src/types.ts';
import type { ImportPlanInput } from '../../src/reconcile/import-types.ts';
import type { ExistingLine, PendingLine, PlanContext } from '../../src/reconcile/types.ts';

export const BANK = 'bank-combank';
export const SAMPATH = 'bank-sampath';
export const UNASSIGNED = 'clearing-unassigned';

export interface RowSpec {
  date: string;
  desc: string;
  amount: number;
  valueDate?: string | null;
  /** Print no running balance for this row. */
  noBalance?: boolean;
  cls?: RowClass;
}

/** A self-consistent statement: balances computed from the opening. */
export function statement(
  opening: number,
  specs: readonly RowSpec[],
  over: Partial<ParsedStatement> = {},
): ParsedStatement {
  let running = opening;
  const rows: StatementRow[] = specs.map((s, seq) => {
    running += s.amount;
    return {
      seq,
      txnDate: s.date,
      valueDate: s.valueDate ?? null,
      description: s.desc,
      amount: s.amount,
      balance: s.noBalance === true ? null : running,
    };
  });
  return {
    bankCode: 'combank',
    format: 'test-v1',
    account: { kind: 'account_number', value: '8000000001' },
    currency: 'LKR',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    opening,
    closing: running,
    openingDerived: false,
    closingDerived: false,
    rows,
    ...over,
  };
}

export function context(over: Partial<PlanContext> = {}): PlanContext {
  return {
    env: { thresholdMajor: 10_000 },
    pool: {
      categories: [
        { id: 'cat-groceries', name: 'Groceries' },
        { id: 'cat-eating-out', name: 'Eating out' },
        { id: 'cat-rent', name: 'Rent' },
      ],
      people: [],
      ownPlaces: [
        { id: BANK, name: 'ComBank', kind: 'bank' },
        { id: SAMPATH, name: 'Sampath', kind: 'bank' },
      ],
      incomeSources: [
        { id: 'inc-salary', name: 'Salary' },
        { id: 'inc-other', name: 'Other income', role: 'other_income' },
      ],
    },
    classify: { rules: [], templates: [], history: new Map(), placeCurrencies: new Map() },
    people: [],
    incomeProfiles: [],
    ownPlaces: [
      { id: BANK, name: 'ComBank', kind: 'bank', aliases: [{ kind: 'account_number', value: '8000000001' }] },
      {
        id: SAMPATH,
        name: 'Sampath',
        kind: 'bank',
        aliases: [{ kind: 'account_number', value: '100000000001' }],
      },
    ],
    fees: { dispenseUnitMinor: null, knownRemaindersMinor: [], learned: [] },
    ...over,
  };
}

export function importInput(st: ParsedStatement, over: Partial<ImportPlanInput> = {}): ImportPlanInput {
  return {
    place: { id: BANK, name: 'ComBank', kind: 'bank', currency: 'LKR', bankCode: 'combank' },
    statement: st,
    rowClasses: st.rows.map(() => ({ kind: 'unknown' })),
    fingerprints: st.rows.map((r) => `fp-${r.seq}-${r.txnDate}-${r.amount}`),
    existingFingerprints: new Set(),
    ledger: { hasReconciled: false, clearedTotal: 0, latestCheckpoint: null },
    pending: [],
    startingBalanceTxnIds: [],
    clearing: [],
    recent: [],
    wallets: new Map(),
    neverPostedAnswered: new Set(),
    context: context(),
    ...over,
  };
}

/** A pending estimate line on the bank (money out by default) with a category counter line. */
export function estimate(over: Partial<PendingLine> & { amount: number; purchaseDate: string }): PendingLine {
  const lineId = over.lineId ?? `line-${crypto.randomUUID()}`;
  const transactionId = over.transactionId ?? `txn-${crypto.randomUUID()}`;
  const accountId = over.accountId ?? BANK;
  const lines: ExistingLine[] = over.lines
    ? [...over.lines]
    : [
        {
          lineId,
          accountId,
          accountKind: accountId === UNASSIGNED ? 'clearing' : 'bank',
          amount: over.amount,
          currency: 'LKR',
          clearState: accountId === UNASSIGNED ? null : 'pending',
        },
        {
          lineId: `${lineId}-counter`,
          accountId: 'cat-eating-out',
          accountKind: 'expense',
          amount: -over.amount,
          currency: 'LKR',
          clearState: null,
        },
      ];
  return {
    lineId,
    transactionId,
    accountId,
    onUnassigned: accountId === UNASSIGNED,
    currency: 'LKR',
    createdAt: '2026-11-01T00:00:00Z',
    merchant: 'SAMPLE CAFE',
    description: 'SAMPLE CAFE COLOMBO 05 LK',
    kind: 'purchase',
    state: 'estimated',
    source: 'sms',
    original: null,
    ...over,
    lines,
  };
}
