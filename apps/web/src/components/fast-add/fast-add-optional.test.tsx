// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddFormData } from '@/lib/data/types';
import { entryView } from '@/lib/entries/entry-form';
import type { EntryChoices } from '@/lib/entries/entry-form';
import { focusReturned } from '@/lib/testing/sheet';
import { FastAddOptional } from './fast-add-optional';

const DATA: AddFormData = {
  picker: {
    categories: [{ id: 'food', name: 'Groceries' }],
    incomeSources: [],
    people: [{ id: 'ama', name: 'Ama' }],
    accounts: [{ id: 'cash', name: 'Cash', systemRole: 'cash_wallet', kind: 'cash', currency: 'LKR' }],
  },
  projects: [],
  today: '2026-12-04',
};

function choices(overrides: Partial<EntryChoices>): EntryChoices {
  return {
    direction: 'out',
    text: '850 lunch',
    placeId: null,
    categoryId: null,
    incomeId: null,
    date: '2026-12-04',
    personId: null,
    splitHalf: false,
    projectId: null,
    ...overrides,
  };
}

function show(picked: Partial<EntryChoices>, data: AddFormData = DATA) {
  const onChange = vi.fn<(patch: Partial<EntryChoices>) => void>();
  const chosen = choices(picked);
  const view = entryView(chosen, {
    accounts: data.picker.accounts,
    people: data.picker.people,
    today: '2026-12-04',
  });
  render(<FastAddOptional data={data} choices={chosen} view={view} onChange={onChange} />);
  return onChange;
}

describe('<FastAddOptional>', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: true,
      media: query,
      addEventListener: vi.fn<() => void>(),
      removeEventListener: vi.fn<() => void>(),
    }));
  });
  afterEach(async () => {
    cleanup();
    await focusReturned();
    vi.unstubAllGlobals();
  });

  it('groups the person under "Optional", starting at "No one"', () => {
    show({});
    expect(screen.queryByRole('group', { name: 'Optional' })).not.toBeNull();
    expect(screen.getByRole('combobox', { name: 'Person' }).textContent).toContain('No one');
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('says a spend’s person owes all of it, and offers to split it in half', async () => {
    const onChange = show({ personId: 'ama' });
    expect(screen.queryByText('Ama owes you all of it.')).not.toBeNull();
    const half = screen.getByRole('switch', { name: 'Split it equally with Ama' });
    await act(async () => {
      fireEvent.click(half);
    });
    expect(onChange).toHaveBeenCalledWith({ splitHalf: true });
  });

  it('says money in from a person paid you back, with no split', () => {
    show({ direction: 'in', personId: 'ama' });
    expect(screen.queryByText('Ama paid you back.')).not.toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('offers a project only when one is active', () => {
    show({});
    expect(screen.queryByRole('combobox', { name: 'Project' })).toBeNull();
    cleanup();
    show({}, { ...DATA, projects: [{ id: 'roof', name: 'Roof repair' }] });
    expect(screen.getByRole('combobox', { name: 'Project' }).textContent).toContain('None');
  });
});
