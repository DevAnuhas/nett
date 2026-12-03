// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { OptionButton } from './option-button';

describe('<OptionButton> accessible name (e2e contract: the option label, exactly)', () => {
  afterEach(() => {
    cleanup();
  });

  it('is named by the label alone, even with a hint and best guess', () => {
    render(<OptionButton label="Groceries" hint="Like your last 2 visits" bestGuess selected />);
    const button = screen.getByRole('button', { name: 'Groceries' });
    expect(button.getAttribute('aria-label')).toBe('Groceries');
    expect(screen.getByText('Best guess. Like your last 2 visits')).toBeDefined();
  });

  it('keeps its name while armed, and says it needs a second tap', () => {
    render(<OptionButton label="It was cancelled" armed />);
    expect(screen.getByRole('button', { name: 'It was cancelled' })).toBeDefined();
    expect(screen.getByText('Tap again to confirm.')).toBeDefined();
  });

  it('has no description when there is nothing to add', () => {
    render(<OptionButton label="Shopping" />);
    expect(screen.getByRole('button', { name: 'Shopping' }).hasAttribute('aria-describedby')).toBe(false);
  });

  it('shows the best guess with a visible label without marking it chosen (design review 2)', () => {
    render(<OptionButton label="Rent" bestGuess />);
    const button = screen.getByRole('button', { name: 'Rent' });
    expect(button.getAttribute('aria-label')).toBe('Rent');
    expect(button.dataset.selected).toBe('false');
    expect(screen.getByText('Best guess').getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByText('Best guess.').id).toBe(button.getAttribute('aria-describedby'));
  });

  it('marks the best guess chosen only when it is selected', () => {
    render(<OptionButton label="Rent" bestGuess selected />);
    expect(screen.getByRole('button', { name: 'Rent' }).dataset.selected).toBe('true');
  });
});
