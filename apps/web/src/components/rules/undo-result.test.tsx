// @vitest-environment happy-dom
/**
 * After an undo the Rules list says what happened in the server's numbers, with "Go to Questions"
 * when payments went back there (the iPhone app's result row), announced and focused.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { useCallback } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { UndoResultArea, useUndoReport } from './undo-result';

function Reporter({ count }: { count: number }) {
  const report = useUndoReport();
  const handleClick = useCallback(() => {
    report(count);
  }, [count, report]);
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

  it('says how many went back to Questions, links there, and takes focus', () => {
    render(
      <UndoResultArea>
        <Reporter count={3} />
      </UndoResultArea>,
    );
    undo();
    const row = screen.getByRole('status');
    expect(row.textContent).toContain('Rule removed. 3 transactions are back in Questions.');
    expect(screen.getByRole('link', { name: 'Go to Questions' }).getAttribute('href')).toBe('/questions');
    expect(document.activeElement).toBe(row);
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
