// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Segmented, SegmentedItem } from './segmented';

function renderPeriod(value: string, onValueChange: (value: string) => void) {
  return render(
    <Segmented label="Period" value={value} onValueChange={onValueChange}>
      <SegmentedItem value="cycle">This cycle</SegmentedItem>
      <SegmentedItem value="month">This month</SegmentedItem>
    </Segmented>,
  );
}

describe('<Segmented>', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('is a named single-choice group with the current segment on', () => {
    renderPeriod('cycle', vi.fn<(value: string) => void>());
    expect(screen.getByRole('radiogroup', { name: 'Period' })).toBeDefined();
    expect(screen.getByRole('radio', { name: 'This cycle' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'This month' }).getAttribute('aria-checked')).toBe('false');
  });

  it('reports the segment picked', async () => {
    const onValueChange = vi.fn<(value: string) => void>();
    renderPeriod('cycle', onValueChange);
    await userEvent.click(screen.getByRole('radio', { name: 'This month' }));
    expect(onValueChange).toHaveBeenCalledWith('month');
  });

  it('keeps the choice when the active segment is pressed again (never reports an empty value)', async () => {
    const onValueChange = vi.fn<(value: string) => void>();
    renderPeriod('cycle', onValueChange);
    await userEvent.click(screen.getByRole('radio', { name: 'This cycle' }));
    expect(onValueChange).not.toHaveBeenCalled();
  });
});
