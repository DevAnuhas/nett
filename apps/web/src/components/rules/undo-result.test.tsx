// @vitest-environment happy-dom
/**
 * After an undo the Rules list says what happened in the server's numbers, with "Go to Questions"
 * when payments went back there (the iPhone app's result row), announced, and focused once the
 * confirmation has closed.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { useCallback } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UndoResultArea, useUndoReport } from './undo-result';

/** Reports `count` on click, and hands what the report returned to `onReported`. */
function Reporter({ count, onReported }: { count: number; onReported?: (row: HTMLElement | null) => void }) {
  const report = useUndoReport();
  const handleClick = useCallback(() => {
    const row = report(count);
    onReported?.(row);
  }, [count, onReported, report]);
  return (
    <button type="button" onClick={handleClick}>
      Undo
    </button>
  );
}

function undo(): void {
  act(() => {
    screen.getByRole('button', { name: 'Undo' }).click();
  });
}

describe('the undo result row', () => {
  afterEach(() => {
    cleanup();
  });

  it('is an empty live region until something is undone', () => {
    render(
      <UndoResultArea>
        <Reporter count={3} />
      </UndoResultArea>,
    );
    expect(screen.getByRole('status').textContent).toBe('');
    expect(screen.queryByRole('link', { name: 'Go to Questions' })).toBeNull();
  });

  it('says how many went back to Questions, links there, and returns itself for the sheet to focus', () => {
    const onReported = vi.fn<(row: HTMLElement | null) => void>();
    render(
      <UndoResultArea>
        <Reporter count={3} onReported={onReported} />
      </UndoResultArea>,
    );
    undo();
    const row = screen.getByRole('status');
    expect(row.textContent).toContain('Rule removed. 3 transactions are back in Questions.');
    expect(screen.getByRole('link', { name: 'Go to Questions' }).getAttribute('href')).toBe('/questions');
    expect(onReported.mock.calls).toStrictEqual([[row]]);
    // Not now: an open sheet's focus trap would take it straight back (undo-result-focus.test.tsx).
    expect(document.activeElement).not.toBe(row);
  });

  it('says one transaction in the singular', () => {
    render(
      <UndoResultArea>
        <Reporter count={1} />
      </UndoResultArea>,
    );
    undo();
    expect(screen.getByRole('status').textContent).toContain(
      'Rule removed. 1 transaction is back in Questions.',
    );
  });

  it('offers no way to Questions when nothing went back', () => {
    render(
      <UndoResultArea>
        <Reporter count={0} />
      </UndoResultArea>,
    );
    undo();
    expect(screen.getByRole('status').textContent).toBe('Rule removed');
    expect(screen.queryByRole('link', { name: 'Go to Questions' })).toBeNull();
  });
});
