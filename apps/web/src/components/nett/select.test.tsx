// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { focusReturned } from '@/lib/testing/sheet';
import { Select } from './select';
import type { SelectOption } from './select';

const DAYS: readonly SelectOption[] = [
  { value: '0', label: 'Sunday' },
  { value: '1', label: 'Monday' },
  { value: '2', label: 'Tuesday', description: 'Market day' },
];

/** matchMedia answering the 768 px query: true for the desktop popover. */
function viewport(wide: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide,
    media: query,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  }));
}

async function open(name: string): Promise<HTMLElement> {
  const trigger = screen.getByRole('combobox', { name });
  await act(async () => {
    fireEvent.click(trigger);
  });
  return trigger;
}

describe('<Select> (no native <select>)', () => {
  beforeEach(() => {
    viewport(true);
  });
  afterEach(async () => {
    cleanup();
    await focusReturned();
    vi.unstubAllGlobals();
  });

  it('is [combobox] named by its label, showing the chosen option, and submits its value', () => {
    const { container } = render(
      <Select label="Cash count on" name="weekday" options={DAYS} defaultValue="1" />,
    );
    expect(screen.getByRole('combobox', { name: 'Cash count on' }).textContent).toContain('Monday');
    expect(container.querySelector('input[name="weekday"]')?.getAttribute('value')).toBe('1');
    expect(container.querySelector('select')).toBeNull();
  });

  it('lists [option]s named by label (and description), and a tap chooses, closes and reports', async () => {
    const onValueChange = vi.fn<(value: string) => void>();
    render(<Select label="Cash count on" options={DAYS} onValueChange={onValueChange} />);
    const trigger = await open('Cash count on');
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toStrictEqual([
      'Sunday',
      'Monday',
      'Tuesday, Market day',
    ]);
    await act(async () => {
      fireEvent.click(screen.getByRole('option', { name: /^Tuesday/u }));
    });
    expect(onValueChange).toHaveBeenCalledWith('2');
    expect(trigger.textContent).toContain('Tuesday');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('moves with the arrows on the list itself and chooses with Enter', async () => {
    const onValueChange = vi.fn<(value: string) => void>();
    render(<Select label="Cash count on" options={DAYS} defaultValue="0" onValueChange={onValueChange} />);
    await open('Cash count on');
    const list = screen.getByRole('listbox', { name: 'Cash count on' });
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    fireEvent.keyDown(list, { key: 'End' });
    await act(async () => {
      fireEvent.keyDown(list, { key: 'Enter' });
    });
    expect(onValueChange).toHaveBeenCalledWith('2');
  });

  it('filters a long list through its search field', async () => {
    render(<Select label="Time zone" options={DAYS} searchLabel="Search time zones" />);
    await open('Time zone');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search time zones' }), {
      target: { value: 'tue' },
    });
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toStrictEqual([
      'Tuesday, Market day',
    ]);
  });

  it('as a filter chip, keeps its screen-reader label inside its own box, so a scrolling row clips it', () => {
    // The label is visually hidden with position absolute. Unless the chip is positioned, the label
    // is placed against the page instead, outside the row's sideways scroller: on a 320 px phone an
    // account's timeline scrolled sideways by 21 px for one hidden "State" label.
    render(
      <Select label="State" variant="chip" options={DAYS} value="1" onValueChange={vi.fn<() => void>()} />,
    );
    const label = screen.getByText('State');
    expect(label.className).toContain('sr-only');
    expect(label.parentElement?.className.split(' ')).toContain('relative');
  });
});
