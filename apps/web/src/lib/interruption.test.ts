// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { personIsBusy } from './interruption';

function page(html: string): void {
  document.body.innerHTML = html;
}

describe('personIsBusy', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('is not busy on a page at rest, or with focus on a link or button', () => {
    page('<main><a href="/plan" id="link">Plan</a><button type="button">Add</button></main>');
    expect(personIsBusy(document)).toBe(false);
    document.querySelector<HTMLElement>('#link')?.focus();
    expect(personIsBusy(document)).toBe(false);
  });

  it('is busy while a picker, sheet, confirmation or menu is open', () => {
    for (const role of ['listbox', 'dialog', 'alertdialog', 'menu']) {
      page(`<main></main><div role="${role}">Open</div>`);
      expect(personIsBusy(document)).toBe(true);
    }
  });

  it('is busy while typing in a field', () => {
    page('<input id="name" aria-label="Account name" />');
    document.querySelector<HTMLElement>('#name')?.focus();
    expect(personIsBusy(document)).toBe(true);
  });
});
