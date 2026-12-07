// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { workspace } from '@nett/server';
import type { StartOverThingCounts } from '@nett/server/workspace.ts';
import { StartOverLists } from './start-over-lists';

const NONE: StartOverThingCounts = {
  account: 0,
  category: 0,
  person: 0,
  transaction: 0,
  statement: 0,
  text: 0,
  photo: 0,
  question: 0,
  rule: 0,
  cap: 0,
  shared_bill: 0,
  income_source: 0,
  goal: 0,
  project: 0,
  investment: 0,
  cash_count: 0,
  alert: 0,
  recurring_charge: 0,
};

/** Each item of a list as its text, the label and, under it, what it holds. */
function items(name: string): string[] {
  const list = screen.getByRole('list', { name });
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');
}

describe('what Start over deletes and keeps', () => {
  afterEach(() => {
    cleanup();
  });

  it('says under each line it deletes what that line holds today, and keeps labels only', () => {
    const lines = workspace.startOverCountText({
      ...NONE,
      transaction: 1204,
      question: 4,
      rule: 3,
      person: 2,
      recurring_charge: 1,
    });
    render(<StartOverLists deletes={lines} />);
    expect(items('Deletes')).toStrictEqual([
      'Your accounts, categories and people2 people',
      'Every transaction1,204 transactions',
      'Statements and SMS sent to Nett, with their files and photos',
      'Questions and rules4 questions, 3 rules',
      'Your plan: savings, caps, shared bills, income, goals and projects',
      'Investments, their prices and cash counts',
      'Alerts already sent',
      'Recurring charge decisions1 recurring charge decision',
    ]);
    expect(items('Keeps')).toStrictEqual(workspace.startOverList('kept'));
  });

  it('says each count as its own line, so it reads after its label', () => {
    const lines = workspace.startOverCountText({ ...NONE, transaction: 1 });
    render(<StartOverLists deletes={lines} />);
    expect(screen.getByText('1 transaction').tagName).toBe('SPAN');
  });

  it('still lists everything when the counts could not be read', () => {
    render(<StartOverLists deletes={null} />);
    expect([items('Deletes'), items('Keeps')]).toStrictEqual([
      workspace.startOverList('wiped'),
      workspace.startOverList('kept'),
    ]);
  });
});
