// @vitest-environment happy-dom
/**
 * The Plan's price and quantity fields refuse a comma that is not a thousands separator, and say
 * how to write the number, instead of reading "35,4554" as 354554 or "2,5" as 25.
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { COMMA_REFUSAL } from '@/lib/format/number-input';
import { GoalForm } from './goal-form';
import { PriceForm } from './price-form';

describe('a decimal comma in the Plan forms', () => {
  afterEach(() => {
    cleanup();
  });

  it('refuses 35,4554 as a unit price, says how to write it, and will not save', async () => {
    const user = userEvent.setup();
    render(<PriceForm holdingId="0b3f1c2e-0011-4000-8000-0000000000a1" today="2026-12-04" />);
    await user.type(screen.getByRole('textbox', { name: 'Price per unit, in rupees' }), '35,4554');
    expect(screen.getByRole('alert').textContent).toBe(COMMA_REFUSAL);
    expect(screen.getByRole('button', { name: 'Save price' })).toHaveProperty('disabled', true);
  });

  it('accepts 35.4554, with nothing to refuse', async () => {
    const user = userEvent.setup();
    render(<PriceForm holdingId="0b3f1c2e-0011-4000-8000-0000000000a1" today="2026-12-04" />);
    await user.type(screen.getByRole('textbox', { name: 'Price per unit, in rupees' }), '35.4554');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save price' })).toHaveProperty('disabled', false);
  });

  it('refuses 2,5 as a goal quantity and says how to write it', async () => {
    const user = userEvent.setup();
    render(<GoalForm today="2026-12-04" />);
    await user.click(screen.getByRole('radio', { name: 'Price per unit' }));
    await user.type(screen.getByRole('textbox', { name: 'How many' }), '2,5');
    expect(screen.getByRole('alert').textContent).toBe(COMMA_REFUSAL);
  });
});
