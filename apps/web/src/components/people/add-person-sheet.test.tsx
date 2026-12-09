// @vitest-environment happy-dom
/**
 * Adding a person: a refusal shows in a toast that keeps its amounts whole (problemToast, never
 * sonner directly), and the sheet stays open with what was typed.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Toaster } from '@/components/ui/sonner';
// oxlint-disable-next-line import/no-namespace -- spy on the already-loaded action without replacing its module
import * as actions from '@/lib/actions/people';
import { dismissToasts, REFUSAL_AMOUNTS, refusalToastRuns, refusalWithAmounts } from '@/lib/feedback/testing';
import { focusReturned, stubViewport } from '@/lib/testing/sheet';
import { AddPersonSheet } from './add-person-sheet';

describe('adding a person', () => {
  afterEach(async () => {
    await dismissToasts();
    cleanup();
    await focusReturned();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('keeps the amounts in a refusal whole, and the sheet open', async () => {
    vi.spyOn(actions, 'addPersonAction').mockResolvedValue(refusalWithAmounts());
    stubViewport(true);
    render(<Toaster />);
    render(<AddPersonSheet />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add person' }));
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Sample Friend' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save person' }));
    });
    await expect(refusalToastRuns()).resolves.toStrictEqual(REFUSAL_AMOUNTS);
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveProperty('value', 'Sample Friend');
  });
});
