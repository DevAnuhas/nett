// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { focusReturned } from '@/lib/testing/sheet';
import { TrackFromForm } from './track-from-form';

/** matchMedia answering the 768 px query: true for the desktop popover. */
function viewport(wide: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide,
    media: query,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  }));
}

async function openPicker(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('combobox', { name: 'Start counting from' }));
  });
}

describe('the Track from form', () => {
  beforeEach(() => {
    viewport(true);
  });
  afterEach(async () => {
    cleanup();
    await focusReturned();
    vi.unstubAllGlobals();
  });

  it('says everything counts when no day was chosen, and offers the first of this month', () => {
    render(<TrackFromForm trackFrom={null} suggested="2026-12-01" today="2026-12-04" />);
    expect([
      screen.queryByText("Nett counts everything you've added. Pick a day to start counting from.") !== null,
      screen.queryByText(/^Nett starts counting from/u),
      screen.getByRole('combobox', { name: 'Start counting from' }).textContent,
      screen.getByRole('button', { name: 'Count from 1 Dec' }).hasAttribute('disabled'),
    ]).toStrictEqual([true, null, '1 Dec', false]);
  });

  it('in onboarding, names the day Continue will save even before one is chosen', () => {
    // Onboarding's Continue saves the suggested day, so "everything counts" would be untrue there.
    render(
      <TrackFromForm trackFrom={null} suggested="2026-12-01" today="2026-12-04" countingFrom="2026-12-01" />,
    );
    expect([
      screen.queryByText('Nett starts counting from 1 Dec') !== null,
      screen.queryByText(/counts everything/u),
      screen.getByRole('button', { name: 'Count from 1 Dec' }).hasAttribute('disabled'),
    ]).toStrictEqual([true, null, false]);
  });

  it('says the chosen day, with nothing to save until another is picked', () => {
    render(<TrackFromForm trackFrom="2026-11-01" suggested="2026-12-01" today="2026-12-04" />);
    expect([
      screen.queryByText('Nett starts counting from 1 Nov') !== null,
      screen.getByRole('combobox', { name: 'Start counting from' }).textContent,
      screen.getByRole('button', { name: 'Count from 1 Nov' }).hasAttribute('disabled'),
    ]).toStrictEqual([true, '1 Nov', true]);
  });

  it('picks the day in the shared month grid, where days after today cannot be chosen', async () => {
    render(<TrackFromForm trackFrom="2026-11-01" suggested="2026-12-01" today="2026-12-04" />);
    await openPicker();
    expect([
      screen.getByRole('grid', { name: 'November 2026' }) !== null,
      screen.getByRole('button', { name: 'Friday 4 December 2026' }).hasAttribute('disabled'),
      screen.getByRole('button', { name: 'Saturday 5 December 2026' }).hasAttribute('disabled'),
    ]).toStrictEqual([true, false, true]);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Friday 20 November 2026' }));
    });
    expect([
      screen.queryByRole('grid'),
      screen.getByRole('combobox', { name: 'Start counting from' }).textContent,
      screen.getByRole('button', { name: 'Count from 20 Nov' }).hasAttribute('disabled'),
    ]).toStrictEqual([null, '20 Nov', false]);
  });

  it('has no native date input', () => {
    const { container } = render(
      <TrackFromForm trackFrom="2026-11-01" suggested="2026-12-01" today="2026-12-04" />,
    );
    expect(container.querySelector('input[type="date"]')).toBeNull();
  });
});
