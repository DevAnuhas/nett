// @vitest-environment happy-dom
/**
 * Plan's add and edit forms (parity with the iPhone app): an edit starts from what the row has and
 * says "Save changes" (an income, "Save <name>"); an add names what it adds. Nothing is submitted
 * here: the inputs they send are pinned in lib/plan/edit.test.ts.
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { GoalView, PlanView } from '@nett/server/contracts.ts';
import { GoalForm } from './goal-form';
import { IncomeForm } from './income-form';
import { ProjectForm } from './project-form';
import { SharedBillForm } from './shared-bill-form';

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

const LAND: GoalView = {
  id: '0b3f1c2e-0002-4000-8000-0000000000b1',
  name: 'Land in Kandy',
  target: lkr(93_750_000),
  fullPrice: lkr(375_000_000),
  saved: lkr(10_000_000),
  progressBps: 1066,
  monthlySavingRate: lkr(4_500_000),
  projectedDate: '2028-08-01',
  targetDate: '2028-01-31',
  onTrack: false,
  explanation: 'At Rs 45,000.00 a month you reach it in Aug 2028.',
  unitLabel: 'perch',
  unitPrice: lkr(150_000_000),
  quantityMilli: 2500,
  depositBps: 2500,
};

const ROOF: PlanView['projects'][number] = {
  id: '0b3f1c2e-0003-4000-8000-0000000000c1',
  name: 'Roof',
  status: 'done',
  budget: lkr(90_000_000),
  spent: lkr(1_000_000),
};

const PEOPLE = [
  { id: '0b3f1c2e-0004-4000-8000-0000000000d1', name: 'Ama Perera' },
  { id: '0b3f1c2e-0004-4000-8000-0000000000d2', name: 'Kamal Silva' },
];
const CATEGORIES = [{ id: '0b3f1c2e-0005-4000-8000-0000000000e1', name: 'Phone & internet' }];

const INTERNET: PlanView['sharedBills'][number] = {
  id: '0b3f1c2e-0006-4000-8000-0000000000f1',
  name: 'Home internet',
  matchPattern: 'SAMPLE TELCO',
  accountId: null,
  myCategoryId: CATEGORIES[0]!.id,
  myWeight: 2,
  shares: [{ personId: PEOPLE[0]!.id, weight: 1 }],
  active: true,
  hitCount: 3,
};

/** A bill an agent set up with a share the form's 0-99 cannot show (the server allows 1000). */
const HEAVY: PlanView['sharedBills'][number] = {
  ...INTERNET,
  shares: [{ personId: PEOPLE[0]!.id, weight: 150 }],
};

function inputValue(element: HTMLElement): string {
  return element instanceof HTMLInputElement ? element.value : '';
}

function value(name: string): string {
  return inputValue(screen.getByRole('textbox', { name }));
}

describe('plan forms that add and edit', () => {
  afterEach(() => {
    cleanup();
  });

  it('edits an income from what it has, under "Save <name>"', () => {
    render(<IncomeForm income={SALARY} />);
    expect([value('Name'), value('Payer on the statement'), value('Expected amount')]).toStrictEqual([
      'Salary',
      'SAMPLE EMPLOYER',
      '250,000.00',
    ]);
    expect(screen.getByRole('switch', { name: 'Salary' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('combobox', { name: 'Expected day' }).textContent).toContain('The 25th');
    expect(screen.getByRole('button', { name: 'Save Salary' })).toHaveProperty('disabled', false);
  });

  it('adds an income once it has a name, and says what is wrong with a payer', async () => {
    const user = userEvent.setup();
    render(<IncomeForm />);
    expect(screen.getByRole('button', { name: 'Add income' })).toHaveProperty('disabled', true);
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Side work');
    expect(screen.getByRole('button', { name: 'Add Side work' })).toHaveProperty('disabled', false);
    await user.type(screen.getByRole('textbox', { name: 'Payer on the statement' }), 'g');
    expect(screen.getByRole('alert').textContent).toBe(
      'The payer is 2 to 80 characters of the statement description.',
    );
    expect(screen.getByRole('button', { name: 'Add Side work' })).toHaveProperty('disabled', true);
  });

  it('edits a project with its status; a new one has none to choose', () => {
    render(<ProjectForm project={ROOF} />);
    expect(value('Project name')).toBe('Roof');
    expect(screen.getByRole('radio', { name: 'Done' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('button', { name: 'Save changes' })).toHaveProperty('disabled', false);
    cleanup();
    render(<ProjectForm />);
    expect(screen.queryByRole('radiogroup', { name: 'Status' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add project' })).toHaveProperty('disabled', true);
  });

  it('edits a per-unit goal with its units, deposit share and target date', () => {
    render(<GoalForm today={TODAY} goal={LAND} />);
    expect(screen.getByRole('radio', { name: 'Price per unit' }).getAttribute('aria-checked')).toBe('true');
    expect([
      value('Unit'),
      value('How many'),
      value('Price per unit'),
      value('Deposit share (optional)'),
    ]).toStrictEqual(['perch', '2.5', '1,500,000.00', '25']);
    expect(screen.getByRole('switch', { name: 'Target date' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('combobox', { name: 'Reach it by' }).textContent).toContain('31 Jan 2028');
    expect(screen.getByRole('button', { name: 'Save changes' })).toHaveProperty('disabled', false);
  });

  it('adds a goal with no target date until one is asked for', async () => {
    const user = userEvent.setup();
    render(<GoalForm today={TODAY} />);
    expect(screen.queryByRole('combobox', { name: 'Reach it by' })).toBeNull();
    await user.click(screen.getByRole('switch', { name: 'Target date' }));
    expect(screen.getByRole('combobox', { name: 'Reach it by' }).textContent).toContain('4 Dec 2027');
    expect(screen.getByRole('button', { name: 'Add goal' })).toHaveProperty('disabled', true);
  });

  it('edits a shared bill with its own weights, 0 for who is not in it', () => {
    render(<SharedBillForm categories={CATEGORIES} people={PEOPLE} bill={INTERNET} />);
    expect([value('Name'), value('Matches description containing')]).toStrictEqual([
      'Home internet',
      'SAMPLE TELCO',
    ]);
    const weights = ['Your share', 'Ama Perera share', 'Kamal Silva share'].map((name) =>
      inputValue(screen.getByRole('spinbutton', { name })),
    );
    expect(weights).toStrictEqual(['2', '1', '0']);
    expect(screen.getByRole('button', { name: 'Save changes' })).toHaveProperty('disabled', false);
  });

  it('says why a share an agent set over 99 keeps Save from working', () => {
    render(<SharedBillForm categories={CATEGORIES} people={PEOPLE} bill={HEAVY} />);
    expect(screen.getByRole('alert').textContent).toBe('Shares are whole numbers from 0 to 99.');
    expect(screen.getByRole('button', { name: 'Save changes' })).toHaveProperty('disabled', true);
  });
});
