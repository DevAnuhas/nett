// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Phone } from './phone';

/** The text of the phone's slab: what sits on the dark, lit part of the app's Home. */
function slabText(): string {
  return document.querySelector('.slab-ground')?.textContent ?? '';
}

/** What the picture says to someone who cannot see it. */
function pictureLabel(): string {
  return screen.getByRole('img').getAttribute('aria-label') ?? '';
}

describe('the phone on Home', () => {
  afterEach(() => {
    cleanup();
  });

  it('is one picture to assistive technology, with its figures in words', () => {
    render(<Phone />);
    const label = pictureLabel();
    expect({
      madeUp: label.includes('with made-up figures'),
      figure: label.includes('Safe to spend today: Rs 6,103.'),
      cycle: label.includes('Rs 103,766 left, 17 days to payday'),
      question: label.includes('Rs 5,321.40 at Sample Market'),
    }).toStrictEqual({ madeUp: true, figure: true, cycle: true, question: true });
  });

  it('hides its inside from assistive technology, so the figures are read once', () => {
    render(<Phone />);
    expect(screen.getByRole('img').querySelector('[aria-hidden="true"]')).toHaveProperty(
      'textContent',
      expect.stringContaining('Safe to spend today'),
    );
  });

  it('holds nothing that can be focused or pressed: it only looks like an app', () => {
    render(<Phone />);
    expect(screen.getByRole('img').querySelectorAll('a, button, input, [tabindex]')).toHaveLength(0);
  });

  it('shows Safe to spend in whole rupees, with no cents: it is an estimate', () => {
    render(<Phone />);
    expect([slabText().includes('Rs6,103'), /6,103\.\d/u.test(slabText())]).toStrictEqual([true, false]);
  });

  it('puts the facts line under the figure: what is left, and the days to payday', () => {
    render(<Phone />);
    expect(slabText()).toContain('Rs 103,766 left17 days to 26 Dec');
  });

  it('keeps the cents on exact figures: the question’s amount and the account balances', () => {
    render(<Phone />);
    const exact = [...document.querySelectorAll('[data-kind="plain"]')].map((amount) => amount.textContent);
    expect(exact).toStrictEqual(['Rs 306,323.27', 'Rs 39,069.15', 'Rs 26,350.00']);
  });

  it('fills the pay cycle track from the data, as an attribute', () => {
    render(<Phone />);
    expect([...document.querySelectorAll('svg line')].map((line) => line.getAttribute('x2'))).toContain('43');
  });

  it('shows real logos only through img, each decorative, on the tile', () => {
    render(<Phone />);
    const images = [...document.querySelectorAll('img')];
    expect(
      images.map((image) => [
        image.getAttribute('src'),
        image.getAttribute('alt'),
        image.parentElement?.dataset.kind,
      ]),
    ).toStrictEqual([
      ['/institutions/combank.png', '', 'plate'],
      ['/institutions/sampath.png', '', 'plate'],
    ]);
  });
});
