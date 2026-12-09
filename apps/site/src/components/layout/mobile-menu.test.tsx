// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { menuLinks } from '@/lib/nav';
import { MobileMenu } from './mobile-menu';

const LINKS = menuLinks(true);

function button(): HTMLElement {
  return screen.getByRole('button');
}

function panel(): HTMLElement {
  const id = button().getAttribute('aria-controls') ?? '';
  const found = document.querySelector(`#${CSS.escape(id)}`);
  if (!(found instanceof HTMLElement)) throw new TypeError('the button controls nothing');
  return found;
}

describe('the phone menu', () => {
  afterEach(() => {
    cleanup();
  });

  it('starts closed, and says so', () => {
    render(<MobileMenu links={LINKS} />);
    expect({
      expanded: button().getAttribute('aria-expanded'),
      name: button().getAttribute('aria-label'),
      hidden: panel().hidden,
    }).toStrictEqual({ expanded: 'false', name: 'Open menu', hidden: true });
  });

  it('opens on a press and names every main link', () => {
    render(<MobileMenu links={LINKS} />);
    fireEvent.click(button());
    expect({
      expanded: button().getAttribute('aria-expanded'),
      name: button().getAttribute('aria-label'),
      hidden: panel().hidden,
      links: within(panel())
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    }).toStrictEqual({
      expanded: 'true',
      name: 'Close menu',
      hidden: false,
      links: LINKS.map((link) => [link.label, link.href]),
    });
  });

  it('closes on a second press', () => {
    render(<MobileMenu links={LINKS} />);
    fireEvent.click(button());
    fireEvent.click(button());
    expect([button().getAttribute('aria-expanded'), panel().hidden]).toStrictEqual(['false', true]);
  });

  it('closes on Escape, from the button or from a link inside', () => {
    render(<MobileMenu links={LINKS} />);
    fireEvent.click(button());
    fireEvent.keyDown(within(panel()).getAllByRole('link')[0]!, { key: 'Escape' });
    expect(panel().hidden).toBe(true);
    fireEvent.click(button());
    fireEvent.keyDown(button(), { key: 'Escape' });
    expect(panel().hidden).toBe(true);
  });

  it('gives focus back to the button when Escape closes it from a link inside', () => {
    render(<MobileMenu links={LINKS} />);
    fireEvent.click(button());
    const link = within(panel()).getAllByRole('link')[0]!;
    link.focus();
    fireEvent.keyDown(link, { key: 'Escape' });
    expect(document.activeElement).toBe(button());
  });

  it('stays open on any other key', () => {
    render(<MobileMenu links={LINKS} />);
    fireEvent.click(button());
    fireEvent.keyDown(button(), { key: 'Tab' });
    expect(panel().hidden).toBe(false);
  });

  it('closes when a link is chosen, so it is not left open over the next page', () => {
    render(<MobileMenu links={LINKS} />);
    fireEvent.click(button());
    const link = within(panel()).getAllByRole('link')[0]!;
    link.addEventListener('click', (event) => {
      event.preventDefault();
    });
    fireEvent.click(link);
    expect(panel().hidden).toBe(true);
  });

  it('is a real button that never submits anything', () => {
    render(<MobileMenu links={LINKS} />);
    expect([button().tagName, button().getAttribute('type')]).toStrictEqual(['BUTTON', 'button']);
  });
});
