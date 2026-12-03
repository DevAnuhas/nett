// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useCallback } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DONE_MS, useActionStatus } from '@/lib/feedback/use-action-status';
import { deferred } from '@/lib/testing/deferred';
import { ActionButton } from './action-button';

/** A Save button whose action the test settles by hand. */
function SaveButton({ action }: { action: () => Promise<boolean> }) {
  const { status, run } = useActionStatus();
  const handleClick = useCallback(() => {
    run(action);
  }, [action, run]);
  return <ActionButton label="Save profile" doneLabel="Saved" status={status} onClick={handleClick} />;
}

/** An action the test settles by hand: true when it worked, false when it was refused. */
function settleable(): { action: () => Promise<boolean>; settle: (worked: boolean) => Promise<void> } {
  const result = deferred<boolean>();
  return {
    action: async () => result.promise,
    settle: async (worked) => {
      result.resolve(worked);
      await result.promise;
    },
  };
}

describe('<ActionButton> with useActionStatus', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('is busy while the action runs, shows done after it worked, then reads as itself again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { action, settle } = settleable();
    render(<SaveButton action={action} />);
    const button = screen.getByRole('button', { name: 'Save profile' });
    await act(async () => {
      fireEvent.click(button);
    });
    expect(button.getAttribute('aria-busy')).toBe('true');
    await act(async () => {
      await settle(true);
    });
    expect(button.textContent).toBe('Saved');
    expect(screen.getByRole('button', { name: 'Save profile' })).toBe(button);
    await act(async () => {
      vi.advanceTimersByTime(DONE_MS);
    });
    expect(button.textContent).toBe('Save profile');
  });

  it('goes straight back to idle when the action is refused', async () => {
    const { action, settle } = settleable();
    render(<SaveButton action={action} />);
    const button = screen.getByRole('button', { name: 'Save profile' });
    await act(async () => {
      fireEvent.click(button);
    });
    await act(async () => {
      await settle(false);
    });
    expect(button.dataset.status).toBe('idle');
    expect(button).toHaveProperty('disabled', false);
  });
});
