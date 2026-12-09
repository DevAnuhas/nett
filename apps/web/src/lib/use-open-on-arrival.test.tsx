// @vitest-environment happy-dom
/**
 * A notice that opens on its own (the AI notice) opens when the person arrives on a page, never over
 * what they have open: then it waits for the next page. Once it has opened, it never opens again.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

/** The frame the hook asked for, held to be run by hand: as the browser runs it, in a task of its own. */
function holdFrames(): { run: () => void } {
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((frame) => {
    frames.push(frame);
    return frames.length;
  });
  return {
    run: () => {
      for (const frame of frames.splice(0)) frame(performance.now());
    },
  };
}

/** The field the person is typing in, for one test; afterEach removes it. */
function typingIn(): HTMLInputElement {
  const field = document.createElement('input');
  field.setAttribute('aria-label', 'Account name');
  document.body.append(field);
  field.focus();
  return field;
}

function noticeOpen(): boolean {
  return screen.queryByRole('note', { name: 'Notice' }) !== null;
}

describe('useOpenOnArrival', () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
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
    typingIn();
    render(<Page arrival="/" picker={false} />);
    await nextFrame();
    expect(noticeOpen()).toBe(false);
  });

  it('opens in the same task as its look, so no click can land between the two', () => {
    // As in a browser: the frame runs as a task of its own, outside React's test batching. If the
    // notice only scheduled its render, a click in that gap could open a picker it then covers.
    const frames = holdFrames();
    render(<Page arrival="/" picker={false} />);
    expect(noticeOpen()).toBe(false);
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', false);
    frames.run();
    expect(noticeOpen()).toBe(true);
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
