// @vitest-environment happy-dom
/**
 * Plan's fields read what they say about themselves (aria-describedby): a hint, and a problem only
 * with its reason, so a field is never marked wrong without saying why.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { GoalFields } from '@/lib/plan/edit';
import { GoalTargetFields } from './goal-target-fields';
import { PatternField } from './pattern-field';
import { PercentField } from './percent-field';
import { PriceForm } from './price-form';

const PER_UNIT: GoalFields = {
  name: 'Land',
  mode: 'per_unit',
  targetMinor: null,
  unitLabel: 'perch',
  unitPriceMinor: 150_000_000,
  quantity: 'abc',
  deposit: '',
  hasTargetDate: false,
  targetDate: '2027-12-04',
};

function noop(): void {
  // What the field does with its value is not what these tests look at.
}

/** The text of everything that describes `control`, in order. */
function description(control: HTMLElement): string[] {
  return (control.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter((id) => id !== '')
    .map((id) => document.querySelector(`[id="${id}"]`)?.textContent ?? `missing ${id}`);
}

describe('plan fields read what they say about themselves', () => {
  afterEach(() => {
    cleanup();
  });

  it('a pattern: its hint and its problem', () => {
    render(
      <PatternField
        id="pattern"
        label="Matches description containing"
        value="g"
        placeholder="SAMPLE TELCO"
        hint="A word or two from the statement description."
        problem="The pattern is 2 to 80 characters."
        onChange={noop}
      />,
    );
    expect(
      description(screen.getByRole('textbox', { name: 'Matches description containing' })),
    ).toStrictEqual(['A word or two from the statement description.', 'The pattern is 2 to 80 characters.']);
  });

  it('a price it cannot read: marked wrong only with the reason, read with its hint', () => {
    render(<PriceForm holdingId="0b3f1c2e-000c-4000-8000-000000000001" today="2026-12-04" />);
    const field = screen.getByRole('textbox', { name: 'Price per unit, in rupees' });
    fireEvent.change(field, { target: { value: 'abc' } });
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(description(field)).toStrictEqual([
      'Type the price per unit, up to six decimals, like 35.4554.',
      'Up to six decimals, as the fund publishes it. Your agent can also set this for you.',
    ]);
  });

  it('a goal quantity it cannot read: marked wrong only with the reason', () => {
    render(<GoalTargetFields fields={PER_UNIT} onPatch={noop} />);
    const field = screen.getByRole('textbox', { name: 'How many' });
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(description(field)).toStrictEqual(['Type how many units, like 15 or 2.5.']);
  });

  it('a percent: its hint', () => {
    render(
      <PercentField
        id="deposit"
        label="Deposit share (optional)"
        value="25"
        valid
        onChange={noop}
        hint="Leave empty to save for the whole price."
      />,
    );
    expect(description(screen.getByRole('textbox', { name: 'Deposit share (optional)' }))).toStrictEqual([
      'Leave empty to save for the whole price.',
    ]);
  });
});
