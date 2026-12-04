import { describe, expect, it } from 'vitest';
import type { GoalView, PlanView } from '@nett/server/contracts.ts';
import {
  EXPECTED_DAY_OPTIONS,
  ME,
  SHARES_PROBLEM,
  addOrSaveLabel,
  addedOrSaved,
  depositBps,
  expectedDayValue,
  goalFields,
  goalInput,
  incomeFields,
  incomeInput,
  incomeSaveLabel,
  parseExpectedDay,
  payerProblem,
  projectFields,
  projectInput,
  projectStatus,
  projectStatusSuffix,
  editedShares,
  sharedBillFields,
  sharedBillInput,
  sharesProblem,
} from './edit';
import { formatMilli, incomeLine, ordinal } from './format';

const lkr = (minor: number) => ({ minor, currency: 'LKR' });
const TODAY = '2026-12-04';

const SALARY: PlanView['incomeProfiles'][number] = {
  accountId: '0b3f1c2e-0001-4000-8000-0000000000a1',
  name: 'Salary',
  isSalary: true,
  payerPattern: 'SAMPLE EMPLOYER',
  expected: lkr(25_000_000),
  expectedDay: 25,
};

function goal(over: Partial<GoalView> = {}): GoalView {
  return {
    id: '0b3f1c2e-0002-4000-8000-0000000000b1',
    name: 'Land in Kandy',
    target: lkr(150_000_000),
    fullPrice: lkr(600_000_000),
    saved: lkr(10_000_000),
    progressBps: 667,
    monthlySavingRate: lkr(4_500_000),
    projectedDate: '2028-08-01',
    targetDate: null,
    onTrack: null,
    explanation: 'At Rs 45,000.00 a month you reach it in Aug 2028.',
    unitLabel: null,
    unitPrice: null,
    quantityMilli: null,
    depositBps: null,
    ...over,
  };
}

const ROOF: PlanView['projects'][number] = {
  id: '0b3f1c2e-0003-4000-8000-0000000000c1',
  name: 'Roof',
  status: 'active',
  budget: lkr(90_000_000),
  spent: lkr(1_000_000),
};

const AMA = { id: '0b3f1c2e-0004-4000-8000-0000000000d1' };
const KAMAL = { id: '0b3f1c2e-0004-4000-8000-0000000000d2' };
const NIMAL = { id: '0b3f1c2e-0004-4000-8000-0000000000d3' };
const PEOPLE = [AMA, KAMAL, NIMAL];
const GROCERIES = '0b3f1c2e-0005-4000-8000-0000000000e1';
const PAYING = '0b3f1c2e-0005-4000-8000-0000000000e2';

const INTERNET: PlanView['sharedBills'][number] = {
  id: '0b3f1c2e-0006-4000-8000-0000000000f1',
  name: 'Home internet',
  matchPattern: 'SAMPLE TELCO',
  accountId: PAYING,
  myCategoryId: GROCERIES,
  myWeight: 2,
  shares: [
    { personId: AMA.id, weight: 1 },
    { personId: KAMAL.id, weight: 3 },
  ],
  active: false,
  hitCount: 4,
};

describe('labels', () => {
  it('names the outcome: Add <name>, Add <thing> before a name, Save changes when editing', () => {
    expect(addOrSaveLabel('project', '  Roof repair ', false)).toBe('Add Roof repair');
    expect(addOrSaveLabel('project', '   ', false)).toBe('Add project');
    expect(addOrSaveLabel('shared bill', 'Home internet', true)).toBe('Save changes');
    expect(addedOrSaved(' Roof ', false)).toBe('Added Roof');
    expect(addedOrSaved('Roof', true)).toBe('Saved Roof');
  });

  it('says Add or Save with the income’s name', () => {
    expect(incomeSaveLabel('', false)).toBe('Add income');
    expect(incomeSaveLabel(' Salary ', false)).toBe('Add Salary');
    expect(incomeSaveLabel('', true)).toBe('Save income');
    expect(incomeSaveLabel('Salary', true)).toBe('Save Salary');
  });
});

describe('format helpers', () => {
  it.each([
    [1, '1st'],
    [2, '2nd'],
    [3, '3rd'],
    [4, '4th'],
    [11, '11th'],
    [12, '12th'],
    [13, '13th'],
    [21, '21st'],
    [22, '22nd'],
    [23, '23rd'],
    [31, '31st'],
  ])('%d is the %s', (day, text) => {
    expect(ordinal(day)).toBe(text);
  });

  it('writes milli-units without floats', () => {
    expect([15_000, 2500, 1250, 1, 0].map((m) => formatMilli(m))).toStrictEqual([
      '15',
      '2.5',
      '1.25',
      '0.001',
      '0',
    ]);
  });

  it('says what an income brings and when', () => {
    expect(incomeLine(SALARY)).toBe('Rs 250,000.00, around the 25th, from SAMPLE EMPLOYER');
    expect(incomeLine({ ...SALARY, expected: null, expectedDay: null, payerPattern: null })).toBe(
      'Amount varies',
    );
  });
});

describe('income', () => {
  it('starts a new income as a salary with nothing else', () => {
    expect(incomeFields(null)).toStrictEqual({
      name: '',
      isSalary: true,
      payer: '',
      expectedMinor: null,
      expectedDay: null,
    });
  });

  it('adds a new income source by name, normalising the payer', () => {
    const fields = { ...incomeFields(null), name: ' Side work ', payer: ' gig  co ', expectedMinor: 500_000 };
    expect(incomeInput(fields, null)).toStrictEqual({
      section: 'income',
      name: 'Side work',
      isSalary: true,
      payerPattern: 'GIG CO',
      expectedMinor: 500_000,
      expectedDay: null,
    });
  });

  it('edits the income it came from, and clears what was emptied with null', () => {
    const fields = { ...incomeFields(SALARY), payer: '', expectedMinor: null, expectedDay: null };
    expect(incomeInput(fields, SALARY)).toStrictEqual({
      section: 'income',
      accountId: SALARY.accountId,
      name: 'Salary',
      isSalary: true,
      payerPattern: null,
      expectedMinor: null,
      expectedDay: null,
    });
  });

  it('round-trips an income it did not change', () => {
    expect(incomeInput(incomeFields(SALARY), SALARY)).toStrictEqual({
      section: 'income',
      accountId: SALARY.accountId,
      name: 'Salary',
      isSalary: true,
      payerPattern: 'SAMPLE EMPLOYER',
      expectedMinor: 25_000_000,
      expectedDay: 25,
    });
  });

  it('treats an expected amount of nothing as varying', () => {
    expect(incomeInput({ ...incomeFields(SALARY), expectedMinor: 0 }, SALARY)).toMatchObject({
      expectedMinor: null,
    });
  });

  it('is not ready without a name, with a long name, or with a payer of one letter', () => {
    expect(incomeInput({ ...incomeFields(SALARY), name: '  ' }, SALARY)).toBeNull();
    expect(incomeInput({ ...incomeFields(SALARY), name: 'x'.repeat(81) }, SALARY)).toBeNull();
    expect(incomeInput({ ...incomeFields(SALARY), payer: 'a' }, SALARY)).toBeNull();
  });

  it('says what is wrong with a payer, in the app’s words, and nothing for none', () => {
    expect(payerProblem('a')).toBe('The payer is 2 to 80 characters of the statement description.');
    expect(payerProblem('x'.repeat(81))).not.toBeNull();
    expect([payerProblem(''), payerProblem('  '), payerProblem('ab')]).toStrictEqual([null, null, null]);
  });

  it('offers Varies and every day of the month, and reads back only those', () => {
    expect(EXPECTED_DAY_OPTIONS).toHaveLength(32);
    expect(EXPECTED_DAY_OPTIONS[0]).toStrictEqual({ value: 'varies', label: 'Varies' });
    expect(EXPECTED_DAY_OPTIONS[25]).toStrictEqual({ value: '25', label: 'The 25th' });
    expect([expectedDayValue(null), expectedDayValue(1)]).toStrictEqual(['varies', '1']);
    expect(['varies', '0', '32', '1.5', '', '7'].map((v) => parseExpectedDay(v))).toStrictEqual([
      null,
      null,
      null,
      null,
      null,
      7,
    ]);
  });
});

describe('goals', () => {
  it('starts a new goal as a fixed amount, Reach it by a year (365 days) from today', () => {
    expect(goalFields(null, TODAY)).toMatchObject({
      mode: 'fixed',
      hasTargetDate: false,
      targetDate: '2027-12-04',
    });
  });

  it('reads a per-unit goal back from its unit price and quantity', () => {
    const perch = goal({
      unitLabel: 'perch',
      unitPrice: lkr(150_000_000),
      quantityMilli: 2500,
      depositBps: 2550,
      targetDate: '2028-01-31',
    });
    expect(goalFields(perch, TODAY)).toStrictEqual({
      name: 'Land in Kandy',
      mode: 'per_unit',
      targetMinor: null,
      unitLabel: 'perch',
      unitPriceMinor: 150_000_000,
      quantity: '2.5',
      deposit: '25.5',
      hasTargetDate: true,
      targetDate: '2028-01-31',
    });
  });

  it('reads a fixed goal’s full price (before the deposit share) as its target', () => {
    expect(goalFields(goal({ depositBps: 2500 }), TODAY)).toMatchObject({
      mode: 'fixed',
      targetMinor: 600_000_000,
      deposit: '25',
    });
  });

  it('adds a goal with no id or currency (the server’s base), nulls for what is empty', () => {
    const fields = { ...goalFields(null, TODAY), name: 'Car', targetMinor: 300_000_000 };
    expect(goalInput(fields, null)).toStrictEqual({
      section: 'goal',
      goal: {
        name: 'Car',
        targetMode: 'fixed',
        targetMinor: 300_000_000,
        depositBps: null,
        targetDate: null,
      },
    });
  });

  it('edits the goal in its own currency and clears a deposit or a date that was emptied', () => {
    const had = goal({
      depositBps: 2500,
      targetDate: '2028-01-31',
      fullPrice: { minor: 100, currency: 'USD' },
    });
    const fields = { ...goalFields(had, TODAY), deposit: '', hasTargetDate: false };
    expect(goalInput(fields, had)).toStrictEqual({
      section: 'goal',
      goal: {
        id: had.id,
        currency: 'USD',
        name: 'Land in Kandy',
        targetMode: 'fixed',
        targetMinor: 100,
        depositBps: null,
        targetDate: null,
      },
    });
  });

  it('switches a fixed goal to a price per unit, with the units read exactly', () => {
    const had = goal();
    const fields = {
      ...goalFields(had, TODAY),
      mode: 'per_unit' as const,
      unitLabel: ' perch ',
      unitPriceMinor: 150_000_000,
      quantity: '1,234.5',
      hasTargetDate: true,
      targetDate: '2029-06-30',
    };
    expect(goalInput(fields, had)).toMatchObject({
      goal: {
        targetMode: 'per_unit',
        unitLabel: 'perch',
        unitPriceMinor: 150_000_000,
        quantityMilli: 1_234_500,
        targetDate: '2029-06-30',
      },
    });
  });

  it('is not ready while something is missing or does not read', () => {
    const base = { ...goalFields(null, TODAY), name: 'Car', targetMinor: 100 };
    const perUnit = {
      ...base,
      mode: 'per_unit' as const,
      unitLabel: 'perch',
      unitPriceMinor: 100,
      quantity: '2',
    };
    expect(goalInput(base, null)).not.toBeNull();
    expect(goalInput(perUnit, null)).not.toBeNull();
    for (const bad of [
      { ...base, name: ' ' },
      { ...base, targetMinor: null },
      { ...base, targetMinor: 0 },
      { ...base, deposit: '101' },
      { ...base, deposit: '0' },
      { ...perUnit, unitLabel: '' },
      { ...perUnit, unitLabel: 'x'.repeat(21) },
      { ...perUnit, quantity: '2,5' },
      { ...perUnit, quantity: '0' },
      { ...perUnit, unitPriceMinor: null },
    ]) {
      expect(goalInput(bad, null)).toBeNull();
    }
  });

  it('reads a deposit share: empty is none, a percent is basis points, anything else is refused', () => {
    expect([
      depositBps(''),
      depositBps('25'),
      depositBps('12.5%'),
      depositBps('0'),
      depositBps('x'),
    ]).toStrictEqual([null, 2500, 1250, undefined, undefined]);
  });
});

describe('projects', () => {
  it('reads statuses it knows and says the ones that are not active', () => {
    expect(['active', 'done', 'archived', 'paused'].map((v) => projectStatus(v))).toStrictEqual([
      'active',
      'done',
      'archived',
      'active',
    ]);
    expect(['active', 'done', 'archived'].map((v) => projectStatusSuffix(v))).toStrictEqual([
      '',
      ' · Done',
      ' · Archived',
    ]);
  });

  it('adds a project without a status (the server makes it active)', () => {
    expect(projectInput({ name: ' Roof ', budgetMinor: null, status: 'done' }, null)).toStrictEqual({
      section: 'project',
      project: { name: 'Roof', budgetMinor: null },
    });
  });

  it('edits a project’s name, budget and status; an emptied budget is cleared', () => {
    const fields = {
      ...projectFields(ROOF),
      name: 'Roof repair',
      budgetMinor: null,
      status: 'archived' as const,
    };
    expect(projectInput(fields, ROOF)).toStrictEqual({
      section: 'project',
      project: { id: ROOF.id, name: 'Roof repair', budgetMinor: null, status: 'archived' },
    });
    expect(projectFields(ROOF)).toStrictEqual({ name: 'Roof', budgetMinor: 90_000_000, status: 'active' });
  });

  it('is not ready without a name', () => {
    expect(projectInput({ ...projectFields(ROOF), name: '' }, ROOF)).toBeNull();
  });
});

describe('shared bills', () => {
  it('splits a new bill evenly with everyone, you included', () => {
    expect(sharedBillFields(null, PEOPLE)).toStrictEqual({
      name: '',
      pattern: '',
      categoryId: null,
      weights: { [ME]: 1, [AMA.id]: 1, [KAMAL.id]: 1, [NIMAL.id]: 1 },
    });
  });

  it('keeps an existing bill’s weights, and leaves out who was not in it', () => {
    expect(sharedBillFields(INTERNET, PEOPLE).weights).toStrictEqual({
      [ME]: 2,
      [AMA.id]: 1,
      [KAMAL.id]: 3,
      [NIMAL.id]: 0,
    });
  });

  it('adds a bill with the pattern normalised and only the people who share it', () => {
    const fields = {
      ...sharedBillFields(null, PEOPLE),
      name: ' Water ',
      pattern: ' sample  water board ',
      categoryId: GROCERIES,
      weights: { [ME]: 1, [AMA.id]: 2, [KAMAL.id]: 0, [NIMAL.id]: 1 },
    };
    expect(sharedBillInput(fields, PEOPLE, null)).toStrictEqual({
      section: 'shared_bill',
      template: {
        name: 'Water',
        matchPattern: 'SAMPLE WATER BOARD',
        myCategoryId: GROCERIES,
        myWeight: 1,
        shares: [
          { personId: AMA.id, weight: 2 },
          { personId: NIMAL.id, weight: 1 },
        ],
      },
    });
  });

  it('edits a bill keeping its paying account and whether it is on, which the server would reset', () => {
    const fields = {
      ...sharedBillFields(INTERNET, PEOPLE),
      weights: { [ME]: 1, [AMA.id]: 1, [NIMAL.id]: 1 },
    };
    expect(sharedBillInput(fields, PEOPLE, INTERNET)).toStrictEqual({
      section: 'shared_bill',
      template: {
        id: INTERNET.id,
        accountId: PAYING,
        active: false,
        name: 'Home internet',
        matchPattern: 'SAMPLE TELCO',
        myCategoryId: GROCERIES,
        myWeight: 1,
        shares: [
          { personId: AMA.id, weight: 1 },
          { personId: NIMAL.id, weight: 1 },
        ],
      },
    });
  });

  it('keeps the share of someone the form does not list (archived since) on an edit that leaves it alone', () => {
    // The Plan page's people come from the picker, which leaves archived people out; the engine
    // still splits this bill to Kamal. Renaming the bill must not quietly drop his share.
    const listed = [AMA, NIMAL];
    const input = sharedBillInput(
      { ...sharedBillFields(INTERNET, listed), name: 'Home fibre' },
      listed,
      INTERNET,
    );
    expect(input).toMatchObject({ section: 'shared_bill', template: { shares: INTERNET.shares } });
  });

  it('sends a bill with no paying account as null, and an unset on-switch as on', () => {
    const { accountId: _a, active: _b, ...bare } = INTERNET;
    expect(sharedBillInput(sharedBillFields(bare, PEOPLE), PEOPLE, bare)).toMatchObject({
      template: { accountId: null, active: true },
    });
  });

  it('is not ready without a name, a 2-120 character pattern, a category, or anyone to share with', () => {
    const ok = { ...sharedBillFields(INTERNET, PEOPLE) };
    expect(sharedBillInput(ok, PEOPLE, INTERNET)).not.toBeNull();
    for (const bad of [
      { ...ok, name: '' },
      { ...ok, pattern: 'x' },
      { ...ok, pattern: 'x'.repeat(121) },
      { ...ok, categoryId: null },
      { ...ok, weights: { [ME]: 1, [AMA.id]: 0, [KAMAL.id]: 0, [NIMAL.id]: 0 } },
      { ...ok, weights: { ...ok.weights, [AMA.id]: 100 } },
      { ...ok, weights: { ...ok.weights, [ME]: -1 } },
    ]) {
      expect(sharedBillInput(bad, PEOPLE, INTERNET)).toBeNull();
    }
  });

  it('keeps the bill’s order: shares it had, then people the form adds', () => {
    const reversed = { ...INTERNET, shares: INTERNET.shares.toReversed() };
    const fields = {
      ...sharedBillFields(reversed, PEOPLE),
      weights: { [ME]: 1, [AMA.id]: 2, [KAMAL.id]: 3, [NIMAL.id]: 1 },
    };
    expect(editedShares(fields, PEOPLE, reversed)).toStrictEqual([
      { personId: KAMAL.id, weight: 3 },
      { personId: AMA.id, weight: 2 },
      { personId: NIMAL.id, weight: 1 },
    ]);
  });

  it('keeps an unlisted person’s share as it is, whatever its weight, and lets the listed ones change', () => {
    const heavy = { ...INTERNET, shares: [...INTERNET.shares, { personId: NIMAL.id, weight: 150 }] };
    const listed = [AMA, KAMAL];
    const fields = { ...sharedBillFields(heavy, listed), weights: { [ME]: 1, [AMA.id]: 0, [KAMAL.id]: 2 } };
    expect(sharesProblem(fields, listed)).toBeNull();
    expect(sharedBillInput(fields, listed, heavy)).toMatchObject({
      template: {
        shares: [
          { personId: KAMAL.id, weight: 2 },
          { personId: NIMAL.id, weight: 150 },
        ],
      },
    });
  });

  it('says why a share over 99 cannot be saved, in the app’s words', () => {
    const big = { ...INTERNET, shares: [{ personId: AMA.id, weight: 150 }] };
    const fields = sharedBillFields(big, PEOPLE);
    expect([sharesProblem(fields, PEOPLE), SHARES_PROBLEM]).toStrictEqual([
      'Shares are whole numbers from 0 to 99.',
      'Shares are whole numbers from 0 to 99.',
    ]);
    expect(sharedBillInput(fields, PEOPLE, big)).toBeNull();
    expect(sharesProblem({ ...fields, weights: { ...fields.weights, [AMA.id]: 99 } }, PEOPLE)).toBeNull();
  });
});
