// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { wholeRuns } from '@/lib/testing/whole-runs';
import { HeroFacts } from './hero-facts';

const FACTS = 'Rs 146,493 left · 24 days to 26 Dec';
const EXPLAIN =
  'Rs 6,086 a day until 26 Dec: Rs 146,092.80 left after savings, set-asides and Rs 12,000.00 of bills, over 24 days.';

/** The element of `tag` whose whole text is `text` (an amount inside it is its own run). */
function byText(tag: string, text: string): HTMLElement {
  return screen.getByText((_, el) => el !== null && el.tagName === tag && el.textContent === text);
}

describe('<HeroFacts> (the line under the hero)', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows the two facts, and keeps the qualifier out of sight until asked', () => {
    render(<HeroFacts facts={FACTS} detail="After savings and set-asides." />);
    expect(byText('SPAN', FACTS)).toBeDefined();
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

  it('keeps each amount whole in the facts and in the explanation, while their words wrap', () => {
    render(<HeroFacts facts={FACTS} detail={EXPLAIN} />);
    expect(wholeRuns(byText('SPAN', FACTS))).toStrictEqual(['Rs 146,493']);
    expect(wholeRuns(byText('P', EXPLAIN))).toStrictEqual(['Rs 6,086', 'Rs 146,092.80', 'Rs 12,000.00']);
  });
});
