// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { focusReturned } from '@/lib/testing/sheet';
import { DatePicker } from './date-picker';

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

describe('<DatePicker> (no native date input)', () => {
  beforeEach(() => {
    viewport(true);
  });
  afterEach(async () => {
    cleanup();
    await focusReturned();
    vi.unstubAllGlobals();
  });

  it('is [combobox] named by its label, showing the date, and submits it as YYYY-MM-DD', () => {
    const { container } = render(
      <DatePicker label="From" name="from" today="2026-12-03" defaultValue="2026-11-20" />,
    );
    expect(screen.getByRole('combobox', { name: 'From' }).textContent).toContain('20 Nov');
    expect(container.querySelector('input[name="from"]')?.getAttribute('value')).toBe('2026-11-20');
    expect(container.querySelector('input[type="date"]')).toBeNull();
  });

  it('opens a month grid of named days with focus on the chosen day, and arrows move it', async () => {
    render(<DatePicker label="From" today="2026-12-03" defaultValue="2026-11-20" />);
    await open('From');
    expect(screen.getByRole('grid', { name: 'November 2026' })).toBeDefined();
    const chosen = screen.getByRole('button', { name: 'Friday 20 November 2026' });
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(chosen);
    });
    await act(async () => {
      fireEvent.keyDown(chosen, { key: 'ArrowDown' });
    });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Friday 27 November 2026' }));
  });

  it('chooses a day with a tap, closes, and reports it', async () => {
    const onValueChange = vi.fn<(iso: string | null) => void>();
    render(<DatePicker label="To" today="2026-12-03" onValueChange={onValueChange} />);
    const trigger = await open('To');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Tuesday 1 December 2026' }));
    });
    expect(onValueChange).toHaveBeenCalledWith('2026-12-01');
    expect(trigger.textContent).toContain('1 Dec');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('refuses days outside its bounds, and clears back to no date', async () => {
    const onValueChange = vi.fn<(iso: string | null) => void>();
    render(
      <DatePicker
        label="To"
        today="2026-12-03"
        defaultValue="2026-12-02"
        min="2026-12-02"
        clearable
        onValueChange={onValueChange}
      />,
    );
    await open('To');
    expect(screen.getByRole('button', { name: 'Tuesday 1 December 2026' })).toHaveProperty('disabled', true);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Clear the date' }));
    });
    expect(onValueChange).toHaveBeenCalledWith(null);
  });
});
