// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { formatMoney } from '@nett/core/money.ts';
import { Amount } from './amount';

const OUT = { minor: -1_245_000, currency: 'LKR' };
const HERO = { minor: 345_000, currency: 'LKR' };
const SMALL = { minor: 85_000, currency: 'LKR' };
const IN = { minor: 500_000, currency: 'LKR' };
const OUT_5K = { minor: -500_000, currency: 'LKR' };
const VOIDED = { minor: -125_000, currency: 'LKR' };
const WHOLE = { minor: 608_600, currency: 'LKR' };
const CENTS = { minor: 608_695, currency: 'LKR' };

function amountEl(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>('.nett-amount');
}

describe('<Amount>', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders exactly formatMoney text with tabular numerals', () => {
    const { container } = render(<Amount value={OUT} />);
    expect(amountEl(container)?.textContent).toBe(formatMoney(OUT));
    expect(amountEl(container)?.textContent).toBe('−Rs 12,450.00');
  });

  it('keeps the visible text exact in the split hero layout', () => {
    const { container } = render(<Amount size="hero" value={HERO} />);
    expect(container.textContent).toBe('Rs3,450.00');
    expect(container.querySelectorAll('span span')).toHaveLength(4);
  });

  it('drops a zero fraction when asked for whole units (Safe to spend, D-129)', () => {
    expect(render(<Amount size="hero" whole value={WHOLE} />).container.textContent).toBe('Rs6,086');
    cleanup();
    expect(amountEl(render(<Amount whole value={WHOLE} />).container)?.textContent).toBe('Rs 6,086');
  });

  it('never hides real cents, even when asked for whole units', () => {
    expect(render(<Amount size="hero" whole value={CENTS} />).container.textContent).toBe('Rs6,086.95');
  });

  it('marks estimates for sight and for screen readers', () => {
    const { container } = render(<Amount estimated value={SMALL} />);
    expect(amountEl(container)?.dataset.estimated).toBe('true');
    expect(amountEl(container)?.textContent).toBe('Rs 850.00, estimated');
  });

  it('colours money in only with an explicit sign', () => {
    const { container, rerender } = render(<Amount sign="always" value={IN} />);
    expect(amountEl(container)?.className).toContain('text-positive');
    expect(container.textContent).toBe('+Rs 5,000.00');
    rerender(<Amount sign="always" value={OUT_5K} />);
    expect(amountEl(container)?.className).not.toContain('text-positive');
  });

  it('does not colour estimates even when positive', () => {
    const { container } = render(<Amount estimated sign="always" value={IN} />);
    expect(amountEl(container)?.className).not.toContain('text-positive');
  });

  it('strikes through void amounts', () => {
    const { container } = render(<Amount voided value={VOIDED} />);
    expect(amountEl(container)?.dataset.void).toBe('true');
    expect(container.textContent).toContain(', void');
  });
});
