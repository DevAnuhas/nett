// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TrackFromForm } from './track-from-form';

describe('the Track from form', () => {
  afterEach(() => {
    cleanup();
  });

  it('says everything counts when no day was chosen, and offers the first of this month', () => {
    render(<TrackFromForm trackFrom={null} suggested="2026-12-01" today="2026-12-04" />);
    expect([
      screen.queryByText("nett counts everything you've added. Pick a day to start counting from.") !== null,
      screen.queryByText(/^nett starts counting from/u),
      screen.getByRole('button', { name: 'Count from 1 Dec' }).hasAttribute('disabled'),
    ]).toStrictEqual([true, null, false]);
  });

  it('says the chosen day, with nothing to save until another is picked', () => {
    render(<TrackFromForm trackFrom="2026-11-01" suggested="2026-12-01" today="2026-12-04" />);
    expect([
      screen.queryByText('nett starts counting from 1 Nov') !== null,
      screen.getByRole('button', { name: 'Count from 1 Nov' }).hasAttribute('disabled'),
    ]).toStrictEqual([true, true]);
  });
});
