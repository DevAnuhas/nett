// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StartOverConfirm } from './start-over-confirm';

/** matchMedia answering the 768 px query: true is the desktop dialog, false the phone sheet. */
function viewport(wide: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide,
    media: query,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  }));
}

async function started(): Promise<void> {
  // The server answers at once.
}

/** Renders Start over and opens its sheet; the names below are the ones J16 uses. */
async function openSheet(onStartOver = vi.fn<(typed: string) => Promise<void>>(started)) {
  render(<StartOverConfirm disabled={false} onStartOver={onStartOver} />);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
  });
  const sheet = await screen.findByRole('alertdialog', { name: 'Start over?' });
  return {
    onStartOver,
    sheet,
    field: screen.getByRole('textbox', { name: /to confirm$/u }),
    confirm: screen.getByRole('button', { name: 'Delete everything and start over' }),
  };
}

describe('start over (the shared ConfirmSheet)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('says what goes, and the destructive button works only once "start over" is typed', async () => {
    viewport(true);
    const { onStartOver, sheet, field, confirm } = await openSheet();
    expect([
      sheet.textContent?.includes('Everything listed under Deletes goes, for good.'),
      screen.getByRole('textbox', { name: 'Type start over to confirm' }) === field,
      confirm.dataset.variant,
      confirm.hasAttribute('disabled'),
    ]).toStrictEqual([true, true, 'destructive', true]);
    fireEvent.change(field, { target: { value: 'start' } });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    fireEvent.change(field, { target: { value: 'Start over ' } });
    expect(confirm.hasAttribute('disabled')).toBe(false);
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(onStartOver.mock.calls).toStrictEqual([['Start over ']]);
  });

  it('closes on Cancel without starting over', async () => {
    viewport(true);
    const { onStartOver } = await openSheet();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
    expect([screen.queryByRole('alertdialog'), onStartOver.mock.calls]).toStrictEqual([null, []]);
  });

  it('on a phone, is the bottom sheet with the same names', async () => {
    viewport(false);
    const { onStartOver, field, confirm } = await openSheet();
    fireEvent.change(field, { target: { value: 'start over' } });
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(onStartOver.mock.calls).toStrictEqual([['start over']]);
  });

  it('cannot be opened in the demo', async () => {
    viewport(true);
    render(<StartOverConfirm disabled onStartOver={started} />);
    const button = screen.getByRole('button', { name: 'Start over' });
    await act(async () => {
      fireEvent.click(button);
    });
    expect([button.hasAttribute('disabled'), screen.queryByRole('alertdialog')]).toStrictEqual([true, null]);
  });
});
