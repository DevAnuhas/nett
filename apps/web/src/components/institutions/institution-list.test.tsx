// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SyntheticEvent } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InstitutionOption } from '@/lib/institutions/filter';
import { InstitutionList } from './institution-list';

function bank(
  code: string,
  name: string,
  shortCode: string,
  support: InstitutionOption['support'],
): InstitutionOption {
  return { code, name, shortCode, kind: 'bank', aliases: [], logo: null, support };
}

/** The aria-label of the row the search field points at (aria-activedescendant). */
function activeName(search: HTMLElement): string | null | undefined {
  const id = search.getAttribute('aria-activedescendant');
  return document.querySelector(`[id="${String(id)}"]`)?.getAttribute('aria-label');
}

const OPTIONS: readonly InstitutionOption[] = [
  bank('boc', 'Bank of Ceylon', 'BOC', 'manual'),
  bank('combank', 'Commercial Bank of Ceylon', 'COMBANK', 'sms_and_statements'),
  bank('sampath', 'Sampath Bank', 'SAMPATH', 'sms_and_statements'),
];

describe('<InstitutionList> (the bank picker list)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('is a search field over options named by full name, short code and what Nett reads', () => {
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
      'Bank of Ceylon, BOC, Manual',
      'Commercial Bank of Ceylon, COMBANK, SMS + statements',
      'Sampath Bank, SAMPATH, SMS + statements',
    ]);
    expect(screen.getByRole('option', { name: /^Sampath Bank/u }).getAttribute('aria-selected')).toBe('true');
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
    expect(screen.getAllByRole('option').map((o) => o.id.split('-').at(-1))).toStrictEqual([
      'boc',
      'combank',
    ]);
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
    expect(activeName(search)).toBe('Bank of Ceylon, BOC, Manual');
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(activeName(search)).toBe('Sampath Bank, SAMPATH, SMS + statements');
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onChoose).toHaveBeenCalledWith('sampath');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('chooses a row on a tap', () => {
    const onChoose = vi.fn<(code: string) => void>();
    render(<InstitutionList kind="wallet" options={OPTIONS} selectedCode={null} onChoose={onChoose} />);
    expect(screen.getByRole('searchbox', { name: 'Search wallets' })).toBeDefined();
    fireEvent.click(screen.getByRole('option', { name: /^Commercial Bank of Ceylon/u }));
    expect(onChoose).toHaveBeenCalledWith('combank');
  });
});
