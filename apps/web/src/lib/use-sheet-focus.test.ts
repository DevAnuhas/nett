// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useSheetFocus } from './use-sheet-focus';

function element(tag: 'button' | 'div' | 'output', text = ''): HTMLElement {
  const created = document.createElement(tag);
  created.textContent = text;
  if (tag === 'output') created.tabIndex = -1;
  document.body.append(created);
  return created;
}

/** Dispatches an auto-focus event on `on`, as Radix's FocusScope does, through `handler`. */
function fire(handler: (event: Event) => void, on: HTMLElement): Event {
  const event = new Event('focusScope.autoFocus', { cancelable: true });
  on.addEventListener('focusScope.autoFocus', handler, { once: true });
  on.dispatchEvent(event);
  return event;
}

/** A sheet opened from `opener` (focused first, as a click does): its content and the hook. */
function openSheet(opener: HTMLElement) {
  const { result } = renderHook(() => useSheetFocus());
  const content = element('div');
  const cancel = document.createElement('button');
  cancel.dataset.autofocus = '';
  content.append(cancel);
  opener.focus();
  fire(result.current.handleOpenAutoFocus, content);
  return { focus: result.current, content, cancel };
}

describe('useSheetFocus', () => {
  afterEach(() => {
    cleanup();
    document.body.replaceChildren();
  });

  it('focuses the data-autofocus control on open', () => {
    const { cancel } = openSheet(element('button', 'Revoke'));
    expect(document.activeElement).toBe(cancel);
  });

  it('returns focus to the opener on close while it is on the page', () => {
    const opener = element('button', 'Revoke');
    const { focus, content } = openSheet(opener);
    const close = fire(focus.handleCloseAutoFocus, content);
    expect(close.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(opener);
  });

  it('leaves focus to the browser on close when the opener has left the page', () => {
    const opener = element('button', 'Revoke');
    const { focus, content } = openSheet(opener);
    opener.remove();
    const close = fire(focus.handleCloseAutoFocus, content);
    expect(close.defaultPrevented).toBe(false);
  });

  it('focuses the element named by focusOnClose when the sheet closes, not the opener', () => {
    const opener = element('button', 'Undo rule');
    const row = element('output', 'Rule removed');
    const { focus, content, cancel } = openSheet(opener);
    focus.focusOnClose(row);
    // Not yet: until it closes, focus is the sheet's.
    expect(document.activeElement).toBe(cancel);
    const close = fire(focus.handleCloseAutoFocus, content);
    expect(close.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(row);
    expect(opener.isConnected).toBe(true);
  });

  it('focuses the element at once when focusOnClose comes after the sheet has closed', () => {
    const opener = element('button', 'Undo rule');
    const row = element('output', 'Rule removed');
    const { focus, content } = openSheet(opener);
    opener.remove();
    fire(focus.handleCloseAutoFocus, content);
    focus.focusOnClose(row);
    expect(document.activeElement).toBe(row);
  });

  it('does nothing when focusOnClose names an element no longer on the page after the close', () => {
    const opener = element('button', 'Undo rule');
    const row = element('output', 'Rule removed');
    const { focus, content } = openSheet(opener);
    fire(focus.handleCloseAutoFocus, content);
    row.remove();
    focus.focusOnClose(row);
    expect(document.activeElement).toBe(opener);
  });

  it('leaves the next opening to return to its own opener', () => {
    const first = element('button', 'Undo rule');
    const row = element('output', 'Rule removed');
    const { focus, content } = openSheet(first);
    focus.focusOnClose(row);
    fire(focus.handleCloseAutoFocus, content);
    const second = element('button', 'Undo rule');
    second.focus();
    fire(focus.handleOpenAutoFocus, content);
    fire(focus.handleCloseAutoFocus, content);
    expect(document.activeElement).toBe(second);
  });
});
