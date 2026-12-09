// @vitest-environment happy-dom
/**
 * The Safe to spend hero on a phone (D-129): a long figure steps down in size rather than run off a
 * 320 px screen, never clipped or split; the facts line under it can wrap, keeping each amount whole.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SafeToSpendCard } from '@/lib/home/subline';
import { byWholeText, wholeRuns } from '@/lib/testing/whole-runs';
import { HeroFigure } from './hero-figure';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });
const FACTS = 'Rs 12,345,678 left · 24 days to 26 Dec';

function card(todayMinor: number): Extract<SafeToSpendCard, { kind: 'figure' }> {
  return {
    kind: 'figure',
    today: LKR(todayMinor),
    overBy: null,
    subline: {
      facts: FACTS,
      detail: 'Rs 514,403 a day until 26 Dec.',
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
    const facts = byWholeText('SPAN', FACTS);
    expect(facts.classList.contains('nett-amount')).toBe(false);
    expect(facts.classList.contains('tabular-nums')).toBe(true);
    expect(facts.classList.contains('whitespace-nowrap')).toBe(false);
    expect(wholeRuns(facts)).toStrictEqual(['Rs 12,345,678']);
  });
});
