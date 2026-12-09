// @vitest-environment happy-dom
/**
 * Approving an app: a refusal shows in a toast that keeps its amounts whole (problemToast, never
 * sonner directly), and the request stays unanswered.
 */
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Toaster } from '@/components/ui/sonner';
// oxlint-disable-next-line import/no-namespace -- spy on the already-loaded action without replacing its module
import * as actions from '@/lib/actions/settings';
import { dismissToasts, REFUSAL_AMOUNTS, refusalToastRuns, refusalWithAmounts } from '@/lib/feedback/testing';
import type { ConsentRequest } from './consent';
import { useConsent } from './use-consent';

describe('approving an app', () => {
  afterEach(async () => {
    await dismissToasts();
    cleanup();
    vi.restoreAllMocks();
  });

  it('keeps the amounts in a refusal whole, and leaves the request unanswered', async () => {
    vi.spyOn(actions, 'recordGrantAction').mockResolvedValue(refusalWithAmounts());
    const request: ConsentRequest = {
      authorizationId: 'sample-authorization',
      client: { id: 'sample-client', name: 'Sample Assistant', host: 'assistant.example.com' },
      email: 'someone@example.com',
    };
    render(<Toaster />);
    // The fixture flow: no Supabase call after the grant.
    const { result } = renderHook(() => useConsent(request, true));
    await act(async () => {
      result.current.approve();
    });
    await expect(refusalToastRuns()).resolves.toStrictEqual(REFUSAL_AMOUNTS);
    expect(result.current.outcome).toBeNull();
  });
});
