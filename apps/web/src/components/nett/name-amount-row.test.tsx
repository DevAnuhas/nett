// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { Amount } from './amount';
import { NameAmountRow } from './name-amount-row';

/* happy-dom does not lay out, so these pin the layout contract the CSS carries (measured at 320,
   375 and 390 px with the fixture sweep): the figure is one unbreakable line, the row may wrap so
   the figure moves under the name, and a name with no spaces breaks rather than push it out. */

const LONG_NAME = 'Wickramasinghearachchigeeverydaysavingsaccount';
const BIG_IN = { minor: 1_234_567_890, currency: 'LKR' };
const BIG_OUT = { minor: -1_234_567_890, currency: 'LKR' };
const SMALL_USD = { minor: 350, currency: 'USD' };

function row(container: HTMLElement): HTMLElement {
  const found = container.querySelector<HTMLElement>('[data-slot="name-amount-row"]');
  if (found === null) throw new Error('no name-and-amount row');
  return found;
}

function classesOf(container: HTMLElement): string[] {
  return row(container).className.split(' ');
}

describe('<NameAmountRow>', () => {
  afterEach(() => {
    cleanup();
  });

  it('keeps the name first and the figure after it, in reading order', () => {
    const { container } = render(
      <NameAmountRow>
        <span>{LONG_NAME}</span>
        <Amount value={BIG_IN} />
      </NameAmountRow>,
    );
    expect([...row(container).children].map((child) => child.textContent)).toStrictEqual([
      LONG_NAME,
      'Rs 12,345,678.90',
    ]);
  });

  it('lets the figure move under the name instead of overflowing the row', () => {
    const { container } = render(
      <NameAmountRow>
        <span>{LONG_NAME}</span>
        <Amount value={BIG_OUT} />
      </NameAmountRow>,
    );
    expect(classesOf(container)).toContain('flex-wrap');
    // The name side keeps at least two fifths of the row (the iPhone's NameAmountLayout share),
    // may shrink below its text and breaks a word it cannot fit.
    expect(classesOf(container)).toStrictEqual(
      expect.arrayContaining([
        '*:first:basis-2/5',
        '*:first:grow',
        '*:first:min-w-0',
        '*:first:break-words',
        '*:last:shrink-0',
      ]),
    );
  });

  it('keeps every figure on one line: the amount is one nowrap Amount, sign and symbol included', () => {
    const { container } = render(
      <NameAmountRow>
        <span>Savings</span>
        <Amount value={BIG_OUT} />
      </NameAmountRow>,
    );
    const amounts = [...container.querySelectorAll('.nett-amount')].map((el) => el.textContent);
    expect(amounts).toStrictEqual(['−Rs 12,345,678.90']);
  });

  it('takes a column of lines on the figure side (a figure per currency, then a short fact)', () => {
    const { container } = render(
      <NameAmountRow>
        <span>Everyday</span>
        <span className="flex flex-col items-end">
          <Amount value={BIG_IN} />
          <Amount value={SMALL_USD} />
          <span>2 accounts not counted</span>
        </span>
      </NameAmountRow>,
    );
    expect(row(container).lastElementChild?.childElementCount).toBe(3);
  });

  it('renders the name as given, so a heading stays a heading', () => {
    const { container } = render(
      <NameAmountRow>
        <h2>Ama Perera</h2>
        <Amount value={BIG_IN} />
      </NameAmountRow>,
    );
    expect(container.querySelector('h2')?.textContent).toBe('Ama Perera');
  });
});
