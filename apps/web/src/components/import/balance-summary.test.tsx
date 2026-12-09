// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { BalanceSummary } from './balance-summary';

const OPENING = { minor: 4_453_050, currency: 'LKR' };
const CLOSING = { minor: 4_218_050, currency: 'LKR' };

/** The list's direct children: what a definition list may hold. */
function listChildren(container: HTMLElement): Element[] {
  const list = container.querySelector('dl');
  if (list === null) throw new Error('no definition list');
  return [...list.children];
}

describe('<BalanceSummary>', () => {
  afterEach(() => {
    cleanup();
  });

  it('is a definition list of name-and-value groups only, each a term with its value', () => {
    const { container } = render(
      <BalanceSummary opening={OPENING} closing={CLOSING} verifiedLabel="Verified to 30 Nov" />,
    );
    const groups = listChildren(container);
    expect(groups.map((group) => group.tagName)).toStrictEqual(['DIV', 'DIV']);
    expect(groups.map((group) => [...group.children].map((child) => child.tagName))).toStrictEqual([
      ['DT', 'DD'],
      ['DT', 'DD'],
    ]);
    expect(groups.map((group) => group.textContent)).toStrictEqual([
      'Opening balanceRs 44,530.50',
      'Closing balanceRs 42,180.50',
    ]);
  });

  it('says how far the statement verifies the account under the totals, outside the list', () => {
    const { container } = render(
      <BalanceSummary opening={OPENING} closing={CLOSING} verifiedLabel="Verified to 30 Nov" />,
    );
    const chip = screen.getByText('Verified to 30 Nov');
    expect(container.querySelector('dl')?.contains(chip)).toBe(false);
  });

  it('shows no verification line when there is none', () => {
    render(<BalanceSummary opening={OPENING} closing={CLOSING} verifiedLabel={null} />);
    expect(screen.queryByText(/Verified/u)).toBeNull();
  });
});
