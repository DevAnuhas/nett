// @vitest-environment happy-dom
/**
 * Saving a plan section: a refusal shows in a toast that keeps its amounts whole (problemToast,
 * never sonner directly).
 */
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Toaster } from '@/components/ui/sonner';
// oxlint-disable-next-line import/no-namespace -- spy on the already-loaded action without replacing its module
import * as actions from '@/lib/actions/plan';
import { dismissToasts, REFUSAL_AMOUNTS, refusalToastRuns, refusalWithAmounts } from '@/lib/feedback/testing';
import { useSetPlan } from './use-set-plan';

describe('saving a plan section', () => {
  afterEach(async () => {
    await dismissToasts();
    cleanup();
    vi.restoreAllMocks();
  });

  it('keeps the amounts in a refusal whole', async () => {
    vi.spyOn(actions, 'setPlanAction').mockResolvedValue(refusalWithAmounts());
    render(<Toaster />);
    const { result } = renderHook(() => useSetPlan());
    await act(async () => {
      result.current.save({ section: 'reserved', amountMinor: 1_234_567_890 }, 'Reserved amount saved');
    });
    await expect(refusalToastRuns()).resolves.toStrictEqual(REFUSAL_AMOUNTS);
  });
});
