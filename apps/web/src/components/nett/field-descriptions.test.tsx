// @vitest-environment happy-dom
/**
 * A field's hint and its error are read with the field (aria-describedby), not only announced once
 * when they appear: someone who tabs back to a field that was refused hears why.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AmountField } from './amount-field';
import { SwitchField } from './switch-field';
import { TextField } from './text-field';

function noop(): void {
  // The switch's state is not what these tests look at.
}

/** The text of everything that describes `control`, in order. */
function description(control: HTMLElement): string[] {
  return (control.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter((id) => id !== '')
    .map((id) => document.querySelector(`[id="${id}"]`)?.textContent ?? `missing ${id}`);
}

describe('field hints and errors', () => {
  afterEach(() => {
    cleanup();
  });

  it("reads an amount field's hint, and its error once the amount is refused", () => {
    render(<AmountField label="Amount" hint="What you paid, with the cents." />);
    const input = screen.getByRole('textbox', { name: 'Amount' });
    expect(description(input)).toStrictEqual(['What you paid, with the cents.']);
    fireEvent.change(input, { target: { value: '-20' } });
    fireEvent.blur(input);
    expect(description(input)).toStrictEqual([
      'What you paid, with the cents.',
      'Enter the amount without a minus sign',
    ]);
  });

  it('gives an amount field no description at all without a hint or an error', () => {
    render(<AmountField label="Amount" />);
    expect(screen.getByRole('textbox', { name: 'Amount' }).hasAttribute('aria-describedby')).toBe(false);
  });

  it("reads a text field's hint", () => {
    render(<TextField id="device" name="device" label="Device name" hint="Shown in Settings." />);
    expect(description(screen.getByRole('textbox', { name: 'Device name' }))).toStrictEqual([
      'Shown in Settings.',
    ]);
  });

  it("reads a switch's consequence and its problem", () => {
    render(
      <SwitchField
        label="Count it in Safe to spend"
        hint="Its balance joins the money you can spend."
        error="Could not save. Try again."
        checked={false}
        onCheckedChange={noop}
      />,
    );
    expect(description(screen.getByRole('switch', { name: 'Count it in Safe to spend' }))).toStrictEqual([
      'Its balance joins the money you can spend.',
      'Could not save. Try again.',
    ]);
  });
});
