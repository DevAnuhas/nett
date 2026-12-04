// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sheetsClosed } from '@/lib/testing/sheet';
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

async function started(_typed: string, _day: string): Promise<void> {
  // The server answers at once.
}

const TODAY = '2026-12-04';
const FIRST_OF_MONTH = '2026-12-01';

function renderStartOver(onStartOver = vi.fn<(typed: string, day: string) => Promise<void>>(started)) {
  render(
    <StartOverConfirm disabled={false} today={TODAY} defaultDay={FIRST_OF_MONTH} onStartOver={onStartOver} />,
  );
  return onStartOver;
}

/**
 * Picks a day in the shared month grid, `monthsBack` months before the one it opens on, and waits
 * until the picker has closed (on a phone its bottom sheet closes with an animation happy-dom never
 * ends on its own).
 */
async function pickDay(name: string, monthsBack = 0): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('combobox', { name: 'After starting over, count from' }));
  });
  for (let i = 0; i < monthsBack; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one month at a time, as a person taps
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    });
  }
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
  await vi.waitFor(() => {
    for (const sheet of document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="closed"]')) {
      fireEvent.animationEnd(sheet, { animationName: getComputedStyle(sheet).animationName });
    }
    expect(screen.queryByRole('grid')).toBeNull();
  });
}

/** Opens Start over's sheet; the names below are the ones J16 uses. */
async function openRendered(onStartOver: ReturnType<typeof renderStartOver>) {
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

/** Renders Start over with the day left as it starts, and opens its sheet. */
async function openSheet(onStartOver = vi.fn<(typed: string, day: string) => Promise<void>>(started)) {
  return openRendered(renderStartOver(onStartOver));
}

describe('start over (the shared ConfirmSheet)', () => {
  afterEach(async () => {
    // A phone sheet closes with an animation happy-dom never ends: end it, or it leaks into the next test.
    await sheetsClosed();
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
    // What was typed goes on, so the server checks it too, with the day picked.
    expect(onStartOver.mock.calls).toStrictEqual([['Start over ', FIRST_OF_MONTH]]);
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
    expect(onStartOver.mock.calls).toStrictEqual([['start over', FIRST_OF_MONTH]]);
  });

  it('cannot be opened in the demo, which offers no day either', async () => {
    viewport(true);
    render(<StartOverConfirm disabled today={TODAY} defaultDay={FIRST_OF_MONTH} onStartOver={started} />);
    const button = screen.getByRole('button', { name: 'Start over' });
    await act(async () => {
      fireEvent.click(button);
    });
    expect([
      button.hasAttribute('disabled'),
      screen.queryByRole('alertdialog'),
      screen.queryByRole('combobox', { name: 'After starting over, count from' }),
    ]).toStrictEqual([true, null, null]);
  });
});

describe('start over: the first day Nett counts afterwards (the app’s picker)', () => {
  afterEach(async () => {
    // A phone sheet closes with an animation happy-dom never ends: end it, or it leaks into the next test.
    await sheetsClosed();
    cleanup();
    vi.unstubAllGlobals();
  });

  it('starts on the first of this month, says what the day does, and offers no day after today', async () => {
    viewport(true);
    renderStartOver();
    const picker = screen.getByRole('combobox', { name: 'After starting over, count from' });
    expect([
      picker.textContent,
      screen.queryByText(
        'Statements and SMS from before this day are left out. A new date applies to what arrives from now on.',
      ) !== null,
    ]).toStrictEqual(['1 Dec', true]);
    await act(async () => {
      fireEvent.click(picker);
    });
    expect([
      screen.getByRole('button', { name: 'Friday 4 December 2026' }).hasAttribute('disabled'),
      screen.getByRole('button', { name: 'Saturday 5 December 2026' }).hasAttribute('disabled'),
    ]).toStrictEqual([false, true]);
  });

  it('says the day picked in the sheet, and starts over from it', async () => {
    viewport(true);
    const onStartOver = renderStartOver();
    await pickDay('Friday 20 November 2026', 1);
    const { sheet, field, confirm } = await openRendered(onStartOver);
    expect(sheet.textContent).toContain(
      'Everything listed under Deletes goes, for good. Then Nett counts from 20 Nov and you set it up again.',
    );
    fireEvent.change(field, { target: { value: 'start over' } });
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(onStartOver.mock.calls).toStrictEqual([['start over', '2026-11-20']]);
  });

  it('on a phone, picks the day in the bottom sheet with the same names', async () => {
    viewport(false);
    const onStartOver = renderStartOver();
    await pickDay('Monday 30 November 2026');
    const { field, confirm } = await openRendered(onStartOver);
    fireEvent.change(field, { target: { value: 'Start over' } });
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(onStartOver.mock.calls).toStrictEqual([['Start over', '2026-11-30']]);
  });

  it('has no native date input', () => {
    viewport(true);
    renderStartOver();
    expect(document.querySelectorAll('input[type="date"], input[type="datetime-local"]')).toHaveLength(0);
  });
});
