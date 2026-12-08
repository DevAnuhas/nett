// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MoneyPlaceOption } from '@/lib/data/types';
import type { SettleDirection } from '@/lib/people/settle-form';
import { SettleUpFields } from './settle-up-fields';

const CASH: MoneyPlaceOption = {
  id: 'cash',
  name: 'Cash',
  systemRole: 'cash_wallet',
  kind: 'cash',
  currency: 'LKR',
};

const OWED = { minor: 200_000, currency: 'LKR' };
const PLACES = [CASH];

function ignore(): void {
  // Nothing is chosen in these tests.
}

function show(direction: SettleDirection, today: string | null): void {
  render(
    <form>
      <SettleUpFields
        name="Ama"
        direction={direction}
        onDirection={ignore}
        owed={OWED}
        onAmount={ignore}
        places={PLACES}
        accountId="cash"
        onAccount={ignore}
        date="2026-12-03"
        today={today}
        onDate={ignore}
      />
    </form>,
  );
}

describe('<SettleUpFields>', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: true,
      media: query,
      addEventListener: vi.fn<() => void>(),
      removeEventListener: vi.fn<() => void>(),
    }));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('asks where money from them went in, starting from what they owe', () => {
    show('they_paid_me', '2026-12-04');
    expect(screen.getByRole('combobox', { name: 'Paid into' }).textContent).toContain('Cash');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount' }).value).toBe('2,000.00');
    expect(screen.getByRole('combobox', { name: 'Date' }).textContent).toContain('3 Dec');
  });

  it('asks where money to them came from', () => {
    show('i_paid_them', '2026-12-04');
    expect(screen.queryByRole('combobox', { name: 'Paid from' })).not.toBeNull();
  });

  it('offers a note, kept to what the server stores, sent with the form', () => {
    show('they_paid_me', '2026-12-04');
    const note = screen.getByRole<HTMLInputElement>('textbox', { name: 'Note (optional)' });
    expect(note.maxLength).toBe(500);
    expect(note.name).toBe('note');
  });

  it('shows the day only once today is known in the owner’s zone', () => {
    show('they_paid_me', null);
    expect(screen.queryByRole('combobox', { name: 'Date' })).toBeNull();
  });
});
