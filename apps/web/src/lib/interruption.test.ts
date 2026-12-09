// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { overlayIsOpen, personIsBusy } from './interruption';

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

  it('is busy while typing in a text area or in content the person edits', () => {
    page('<textarea id="note" aria-label="Note"></textarea>');
    document.querySelector<HTMLElement>('#note')?.focus();
    expect(personIsBusy(document)).toBe(true);
    page('<div id="edit" contenteditable="true" tabindex="0">Draft</div>');
    document.querySelector<HTMLElement>('#edit')?.focus();
    expect(personIsBusy(document)).toBe(true);
  });

  it('is not busy for what never takes focus from them: a toast, a tooltip', () => {
    page('<main></main><div role="status">Saved</div><div role="tooltip">Add a payment</div>');
    expect(personIsBusy(document)).toBe(false);
  });

  it('is not busy for an overlay on its way out', () => {
    page('<main></main><div role="dialog" data-state="closed">Closing</div>');
    expect(personIsBusy(document)).toBe(false);
  });
});

describe('overlayIsOpen', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('sees an open confirmation, but not focus in a field', () => {
    page('<div role="alertdialog" data-state="open">Revoke?</div>');
    expect(overlayIsOpen(document)).toBe(true);
    page('<input id="name" aria-label="Name" />');
    document.querySelector<HTMLElement>('#name')?.focus();
    expect(overlayIsOpen(document)).toBe(false);
  });
});
