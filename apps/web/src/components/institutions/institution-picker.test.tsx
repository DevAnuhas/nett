// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InstitutionOption } from '@/lib/institutions/filter';
import { focusReturned } from '@/lib/testing/sheet';
import { InstitutionPicker } from './institution-picker';

const OPTIONS: readonly InstitutionOption[] = [
  {
    code: 'boc',
    name: 'Bank of Ceylon',
    shortCode: 'BOC',
    kind: 'bank',
    aliases: [],
    logo: 'boc.png',
  },
  {
    code: 'sampath',
    name: 'Sampath Bank',
    shortCode: 'SAMPATH',
    kind: 'bank',
    aliases: [],
    logo: null,
  },
];

/** matchMedia answering the 768 px query: true for the desktop popover, false for the phone sheet. */
function viewport(wide: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide,
    media: query,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  }));
}

function desktop(): void {
  viewport(true);
}

describe('<InstitutionPicker> (contracts §C)', () => {
  beforeEach(() => {
    desktop();
  });
  afterEach(async () => {
    cleanup();
    await focusReturned();
    vi.unstubAllGlobals();
  });

  it('is [combobox] "Bank" that names the dialog it opens', () => {
    render(<InstitutionPicker kind="bank" options={OPTIONS} name="bankCode" />);
    const trigger = screen.getByRole('combobox', { name: 'Bank' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.textContent).toContain('Choose a bank');
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const controls = String(trigger.getAttribute('aria-controls'));
    expect(document.querySelector(`[id="${controls}"]`)?.getAttribute('role')).toBe('dialog');
    expect(screen.getByRole('searchbox', { name: 'Search banks' })).toBeDefined();
  });

  it('shows the chosen name in the trigger, closes, and submits the code', async () => {
    const { container } = render(<InstitutionPicker kind="bank" options={OPTIONS} name="bankCode" />);
    const trigger = screen.getByRole('combobox', { name: 'Bank' });
    fireEvent.click(trigger);
    await act(async () => {
      fireEvent.click(screen.getByRole('option', { name: /^Sampath Bank/u }));
    });
    expect(trigger.textContent).toContain('Sampath Bank');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('input[name="bankCode"]')?.getAttribute('value')).toBe('sampath');
  });

  it('is [combobox] "Wallet" for wallets, with what was chosen before', () => {
    render(<InstitutionPicker kind="wallet" options={OPTIONS} name="bankCode" defaultValue="boc" />);
    expect(screen.getByRole('combobox', { name: 'Wallet' }).textContent).toContain('Bank of Ceylon');
  });

  it('is [combobox] "Bank" for a credit card too: a card names its bank (D-130)', () => {
    render(<InstitutionPicker kind="credit_card" options={OPTIONS} name="bankCode" />);
    const trigger = screen.getByRole('combobox', { name: 'Bank' });
    expect(trigger.textContent).toContain('Choose a bank');
  });

  it('on a phone, moves focus into the sheet’s search field, so typing filters and Tab stays inside', async () => {
    viewport(false);
    render(<InstitutionPicker kind="bank" options={OPTIONS} name="bankCode" />);
    await act(async () => {
      fireEvent.click(screen.getByRole('combobox', { name: 'Bank' }));
    });
    const search = await screen.findByRole('searchbox', { name: 'Search banks' });
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(search);
    });
  });
});
