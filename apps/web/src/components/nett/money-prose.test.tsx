// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MINUS } from '@nett/core/money.ts';
import { MoneyProse } from './money-prose';

describe('<MoneyProse>', () => {
  afterEach(() => {
    cleanup();
  });

  it('keeps each amount on one line and the sentence exactly as written', () => {
    const text = `8,823.456789 units at Rs 35.4554 (20 Nov), down ${MINUS}Rs 12,345,678.90`;
    const { container } = render(
      <p>
        <MoneyProse text={text} />
      </p>,
    );
    expect(container.textContent).toBe(text);
    const kept = [...container.querySelectorAll('span.whitespace-nowrap')].map((el) => el.textContent);
    expect(kept).toStrictEqual(['Rs 35.4554', `${MINUS}Rs 12,345,678.90`]);
  });

  it('renders the same amount twice in one sentence twice', () => {
    const { container } = render(<MoneyProse text="Rs 1.00 then Rs 1.00" />);
    expect(container.querySelectorAll('span.whitespace-nowrap')).toHaveLength(2);
    expect(container.textContent).toBe('Rs 1.00 then Rs 1.00');
  });

  it('leaves a sentence without amounts as plain text', () => {
    const { container } = render(<MoneyProse text="Valued by you on 1 Oct" />);
    expect(container.innerHTML).toBe('Valued by you on 1 Oct');
  });
});
