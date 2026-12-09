// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { importHeldRow } from '@/dev/fixtures/imports';
import { wholeRuns } from '@/lib/testing/whole-runs';
import { HeldResult } from './held-result';

describe('<HeldResult>', () => {
  afterEach(() => {
    cleanup();
  });

  it('keeps the amount in its heading whole, the words exactly the title', () => {
    render(<HeldResult result={importHeldRow} today="2026-12-04" />);
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.textContent).toContain('Rs 1,250.00');
    expect(wholeRuns(heading)).toStrictEqual(['Rs 1,250.00']);
  });
});
