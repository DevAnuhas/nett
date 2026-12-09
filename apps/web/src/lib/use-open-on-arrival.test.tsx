// @vitest-environment happy-dom
/**
 * A notice that opens on its own (the AI notice) opens when the person arrives on a page, never over
 * what they have open: then it waits for the next page. Once it has opened, it never opens again.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { nextFrame } from './testing/next-frame';
import { useOpenOnArrival } from './use-open-on-arrival';

/** The notice as a page shows it, and a picker the person may have open when it arrives. */
function Page({ arrival, picker }: { arrival: string; picker: boolean }) {
  const [open, close] = useOpenOnArrival(arrival);
  return (
    <>
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Nett's pickers are ARIA listboxes, never a native select (D-054) */}
      {picker ? <div role="listbox" aria-label="Bank" /> : null}
      {open ? (
        <div role="note" aria-label="Notice">
          <button type="button" onClick={close}>
            Not now
          </button>
        </div>
      ) : null}
    </>
  );
}

function noticeOpen(): boolean {
  return screen.queryByRole('note', { name: 'Notice' }) !== null;
}

describe('useOpenOnArrival', () => {
  afterEach(() => {
    cleanup();
  });

  it('opens when the person arrives and nothing is open', async () => {
    render(<Page arrival="/" picker={false} />);
    await nextFrame();
    expect(noticeOpen()).toBe(true);
  });

  it('waits while a picker is open, and opens on the next page once nothing is', async () => {
    const { rerender } = render(<Page arrival="/onboarding" picker />);
    await nextFrame();
    expect(noticeOpen()).toBe(false);
    // Closing the picker on the same page does not bring it up mid-task.
    rerender(<Page arrival="/onboarding" picker={false} />);
    await nextFrame();
    expect(noticeOpen()).toBe(false);
    rerender(<Page arrival="/plan" picker={false} />);
    await nextFrame();
    expect(noticeOpen()).toBe(true);
  });

  it('waits while the person is typing', async () => {
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    render(<Page arrival="/" picker={false} />);
    await nextFrame();
    expect(noticeOpen()).toBe(false);
    field.remove();
  });

  it('never opens again once closed, on any later page', async () => {
    const { rerender } = render(<Page arrival="/" picker={false} />);
    await nextFrame();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    });
    expect(noticeOpen()).toBe(false);
    rerender(<Page arrival="/plan" picker={false} />);
    await nextFrame();
    expect(noticeOpen()).toBe(false);
  });
});
