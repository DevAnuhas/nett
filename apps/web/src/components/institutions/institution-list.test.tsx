// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react';
import type { SyntheticEvent } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InstitutionOption } from '@/lib/institutions/filter';
import { afterSheetTest } from '@/lib/testing/sheet';
import { InstitutionList } from './institution-list';

function bank(code: string, name: string, shortCode: string, aliases: string[] = []): InstitutionOption {
  return { code, name, shortCode, kind: 'bank', aliases, logo: null };
}

/** The aria-label of the row the search field points at (aria-activedescendant). */
function activeName(search: HTMLElement): string | null | undefined {
  const id = search.getAttribute('aria-activedescendant');
  return document.querySelector(`[id="${String(id)}"]`)?.getAttribute('aria-label');
}

const OPTIONS: readonly InstitutionOption[] = [
  bank('boc', 'Bank of Ceylon', 'BOC', ['ceylon']),
  bank('combank', 'Commercial Bank of Ceylon', 'COMBANK', ['commercial', 'comb']),
  bank('hnb', 'Hatton National Bank', 'HNB', ['hatton']),
  bank('sampath', 'Sampath Bank', 'SAMPATH'),
];

/** The codes of the rows on show, in order. */
function shownCodes(): string[] {
  return screen.getAllByRole('option').map((o) => o.id.split('-').at(-1) ?? '');
}

describe('<InstitutionList> (the bank picker list)', () => {
  afterEach(async () => {
    await afterSheetTest();
    vi.restoreAllMocks();
  });

  it('is a search field over options named by the full name only (D-130)', () => {
    render(
      <InstitutionList
        kind="bank"
        options={OPTIONS}
        selectedCode="sampath"
        onChoose={vi.fn<(code: string) => void>()}
      />,
    );
    expect(screen.getByRole('searchbox', { name: 'Search banks' })).toBeDefined();
    const names = screen.getAllByRole('option').map((o) => o.getAttribute('aria-label'));
    expect(names).toStrictEqual([
      'Bank of Ceylon',
      'Commercial Bank of Ceylon',
      'Hatton National Bank',
      'Sampath Bank',
    ]);
    expect(screen.getByRole('option', { name: 'Sampath Bank' }).getAttribute('aria-selected')).toBe('true');
  });

  it('shows each row as its tile and name only: no short code, no badge of what Nett reads', () => {
    render(
      <InstitutionList
        kind="bank"
        options={OPTIONS}
        selectedCode={null}
        onChoose={vi.fn<(code: string) => void>()}
      />,
    );
    const rows = screen.getAllByRole('option');
    // A monogram tile is decorative (aria-hidden): what a row says is its name.
    const said = rows.map((row) =>
      [...row.querySelectorAll('span:not([aria-hidden="true"])')]
        .filter((el) => el.children.length === 0)
        .map((el) => el.textContent)
        .join('|'),
    );
    expect(said).toStrictEqual(OPTIONS.map((o) => o.name));
    expect(document.body.textContent).not.toMatch(/Manual|SMS \+ statements|Statements|COMBANK|SAMPATH/u);
    expect(document.querySelector('[data-slot="badge"]')).toBeNull();
  });

  it('still finds a bank by its short code or an alias, though neither is shown', () => {
    render(
      <InstitutionList
        kind="bank"
        options={OPTIONS}
        selectedCode={null}
        onChoose={vi.fn<(code: string) => void>()}
      />,
    );
    const search = screen.getByRole('searchbox', { name: 'Search banks' });
    fireEvent.change(search, { target: { value: 'HNB' } });
    expect(shownCodes()).toStrictEqual(['hnb']);
    fireEvent.change(search, { target: { value: 'hatton' } });
    expect(shownCodes()).toStrictEqual(['hnb']);
    fireEvent.change(search, { target: { value: 'comb' } });
    expect(shownCodes()).toStrictEqual(['combank']);
  });

  it("speaks of banks in a credit card's list, as for a bank account (D-130)", () => {
    render(
      <InstitutionList
        kind="credit_card"
        options={OPTIONS}
        selectedCode={null}
        onChoose={vi.fn<(code: string) => void>()}
      />,
    );
    const search = screen.getByRole('searchbox', { name: 'Search banks' });
    expect(screen.getByRole('listbox', { name: 'Banks' })).toBeDefined();
    fireEvent.change(search, { target: { value: 'nowhere' } });
    expect(screen.getByRole('status').textContent).toBe('No bank matches “nowhere”.');
  });

  it('filters as you type, and says so when nothing matches', () => {
    render(
      <InstitutionList
        kind="bank"
        options={OPTIONS}
        selectedCode={null}
        onChoose={vi.fn<(code: string) => void>()}
      />,
    );
    const search = screen.getByRole('searchbox', { name: 'Search banks' });
    fireEvent.change(search, { target: { value: 'ceylon' } });
    expect(shownCodes()).toStrictEqual(['boc', 'combank']);
    fireEvent.change(search, { target: { value: 'nowhere' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByRole('status').textContent).toBe('No bank matches “nowhere”.');
  });

  it('moves the active row with the arrows and chooses it with Enter, without submitting the form', () => {
    const onChoose = vi.fn<(code: string) => void>();
    const onSubmit = vi.fn<(event: SyntheticEvent<HTMLFormElement>) => void>((event) => {
      event.preventDefault();
    });
    render(
      <form onSubmit={onSubmit}>
        <InstitutionList kind="bank" options={OPTIONS} selectedCode={null} onChoose={onChoose} />
      </form>,
    );
    const search = screen.getByRole('searchbox', { name: 'Search banks' });
    expect(activeName(search)).toBe('Bank of Ceylon');
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(activeName(search)).toBe('Sampath Bank');
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onChoose).toHaveBeenCalledWith('sampath');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('chooses a row on a tap', () => {
    const onChoose = vi.fn<(code: string) => void>();
    render(<InstitutionList kind="wallet" options={OPTIONS} selectedCode={null} onChoose={onChoose} />);
    expect(screen.getByRole('searchbox', { name: 'Search wallets' })).toBeDefined();
    fireEvent.click(screen.getByRole('option', { name: 'Commercial Bank of Ceylon' }));
    expect(onChoose).toHaveBeenCalledWith('combank');
  });
});
