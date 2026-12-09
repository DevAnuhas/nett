// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ConfirmActions } from './confirm-actions';

function noop(): void {
  // Nothing is confirmed or cancelled in these tests.
}

const OUTCOME = 'Revoke Wickramasinghe Arachchige’s iPhone 15 Pro Max (work)';

describe('<ConfirmActions>', () => {
  afterEach(() => {
    cleanup();
  });

  it('wraps an outcome label that names something long, so the action never runs out of the sheet', () => {
    render(
      <ConfirmActions
        confirmLabel={OUTCOME}
        cancelLabel="Cancel"
        tone="destructive"
        pending={false}
        onConfirm={noop}
        onCancel={noop}
      />,
    );
    expect(screen.getByRole('button', { name: OUTCOME }).className).toContain('whitespace-normal');
  });
});
