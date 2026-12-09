// @vitest-environment happy-dom
/**
 * N opens fast add from anywhere, but never over what the person has open (a confirmation asking
 * "Revoke …?", a sheet, a picker, a menu) and never while they type. It used to check sheets only,
 * so N over a confirmation opened fast add on top of it.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { opensFastAdd } from './fast-add-key';

function press(
  key: string,
  init: KeyboardEventInit = {},
  target: EventTarget = document.body,
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, 'target', { value: target });
  return event;
}

function page(html: string): void {
  document.body.innerHTML = html;
}

/** The element `selector` names on the page; fails loudly when it is not there. */
function find(selector: string): Element {
  const found = document.querySelector(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found;
}

describe('opensFastAdd', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('opens on N or n with nothing open', () => {
    page('<main>Home</main>');
    expect(opensFastAdd(press('n'), document)).toBe(true);
    expect(opensFastAdd(press('N'), document)).toBe(true);
  });

  it('does not open over an open confirmation, sheet, picker or menu', () => {
    for (const role of ['alertdialog', 'dialog', 'listbox', 'menu']) {
      page(`<main>Settings</main><div role="${role}" data-state="open">Open</div>`);
      expect(opensFastAdd(press('n'), document)).toBe(false);
    }
  });

  it('does not open while typing, with a modifier, or for another key', () => {
    page('<input id="name" aria-label="Name" />');
    expect(opensFastAdd(press('n', {}, find('#name')), document)).toBe(false);
    page('<main>Home</main>');
    expect(opensFastAdd(press('n', { metaKey: true }), document)).toBe(false);
    expect(opensFastAdd(press('n', { ctrlKey: true }), document)).toBe(false);
    expect(opensFastAdd(press('m'), document)).toBe(false);
  });
});
