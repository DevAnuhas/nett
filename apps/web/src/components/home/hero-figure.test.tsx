// @vitest-environment happy-dom
/**
 * The Safe to spend hero on a phone (D-129): a long figure steps down in size rather than run off a
 * 320 px screen, never clipped or split; the facts line under it can wrap, keeping each amount whole.
 */
import { cleanup, getDefaultNormalizer, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SafeToSpendCard } from '@/lib/home/subline';
import { HeroFigure } from './hero-figure';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });

function card(todayMinor: number): Extract<SafeToSpendCard, { kind: 'figure' }> {
  return {
    kind: 'figure',
    today: LKR(todayMinor),
    overBy: null,
    subline: {
      facts: 'Rs\u00A012,345,678 left · 24 days to 26 Dec',
      detail: 'Rs\u00A0514,403 a day until 26 Dec.',
    },
  };
}

function figure(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>('.nett-amount[data-size]');
}

describe('<HeroFigure>', () => {
  afterEach(() => {
    cleanup();
  });

  it('keeps the full size for six digits', () => {
    const { container } = render(<HeroFigure card={card(99_999_900)} />);
    expect(figure(container)?.dataset.size).toBe('hero');
    expect(figure(container)?.textContent).toBe('Rs999,999');
  });

  it('steps down for a seven-digit figure, whole and unsplit', () => {
    const { container } = render(<HeroFigure card={card(123_456_700)} />);
    expect(figure(container)?.dataset.size).toBe('hero-md');
    expect(figure(container)?.textContent).toBe('Rs1,234,567');
  });

  it('steps down again for an eight-digit figure', () => {
    const { container } = render(<HeroFigure card={card(1_234_567_800)} />);
    expect(figure(container)?.dataset.size).toBe('hero-sm');
    expect(figure(container)?.textContent).toBe('Rs12,345,678');
  });

  it('lets the facts line wrap: it is not a single unbreakable amount', () => {
    render(<HeroFigure card={card(99_999_900)} />);
    // Matched exactly: the default normaliser would turn the no-break space into a plain one.
    const facts = screen.getByText('Rs\u00A012,345,678 left · 24 days to 26 Dec', {
      normalizer: getDefaultNormalizer({ collapseWhitespace: false }),
    });
    expect(facts.classList.contains('nett-amount')).toBe(false);
    expect(facts.classList.contains('tabular-nums')).toBe(true);
  });
});
