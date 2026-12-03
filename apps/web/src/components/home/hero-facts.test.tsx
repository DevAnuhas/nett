// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { HeroFacts } from './hero-facts';

describe('<HeroFacts> (the line under the hero)', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows the two facts, and keeps the qualifier out of sight until asked', () => {
    render(<HeroFacts facts="Rs 146,493 left · 24 days to 26 Dec" detail="After savings and set-asides." />);
    expect(screen.getByText('Rs 146,493 left · 24 days to 26 Dec')).toBeDefined();
    const button = screen.getByRole('button', { name: 'How this is worked out' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText('After savings and set-asides.')).toHaveProperty('hidden', true);
  });

  it('reveals and hides the qualifier with a real button (keyboard and touch alike)', () => {
    render(<HeroFacts facts="Rs 0 left · 1 day, ends today" detail="After savings and set-asides." />);
    const button = screen.getByRole('button', { name: 'How this is worked out' });
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('After savings and set-asides.')).toHaveProperty('hidden', false);
    expect(button.getAttribute('aria-controls')).toBe(screen.getByText('After savings and set-asides.').id);
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });
});
