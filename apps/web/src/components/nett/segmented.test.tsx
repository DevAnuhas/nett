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

  it('moves a segment to a second row, and wraps its label, rather than run out of the control', () => {
    // "Wickramasinghearachchige paid me" beside "I paid Wickramasinghearachchige" ran off a 320 px
    // sheet: segments never shrink below their label, and the track could not wrap.
    render(
      <Segmented label="Who paid" value="they_paid_me" onValueChange={vi.fn<(value: string) => void>()}>
        <SegmentedItem value="they_paid_me">Wickramasinghearachchige paid me</SegmentedItem>
        <SegmentedItem value="i_paid_them">I paid Wickramasinghearachchige</SegmentedItem>
      </Segmented>,
    );
    const track = screen.getByRole('radiogroup', { name: 'Who paid' }).className.split(' ');
    expect(track).toContain('flex-wrap');
    const segment = screen
      .getByRole('radio', { name: 'I paid Wickramasinghearachchige' })
      .className.split(' ');
    expect(segment).toStrictEqual(
      expect.arrayContaining([
        'min-w-fit',
        'whitespace-normal',
        'h-auto',
        'min-h-11',
        '[overflow-wrap:anywhere]',
      ]),
    );
    expect(segment).not.toContain('whitespace-nowrap');
    expect(segment).not.toContain('h-11');
  });
});
