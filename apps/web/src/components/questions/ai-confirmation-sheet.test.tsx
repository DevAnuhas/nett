// @vitest-environment happy-dom
// oxlint-disable react-perf/jsx-no-new-object-as-prop -- keep one synthetic target through a layout change
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfirmResult, RememberedSplitProposal } from '@nett/server/contracts-ai.ts';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
// oxlint-disable-next-line import/no-namespace -- spy on the already-loaded action without replacing its module
import * as actions from '@/lib/actions/ai';
import type { ActionResult } from '@/lib/data/result';
import type { PickerTarget } from '@/lib/questions/options';
import { deferred } from '@/lib/testing/deferred';
import { SomethingElseSheet } from './something-else-sheet';

function testViewport() {
  let desktop = true;
  const listeners = new Set<() => void>();
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return desktop;
    },
    media: query,
    addEventListener: (_event: string, listener: () => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_event: string, listener: () => void) => {
      listeners.delete(listener);
    },
  }));
  return () => {
    desktop = false;
    for (const listener of listeners) listener();
  };
}

describe('something else confirmation', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('keeps Undo available when the sheet layout changes during confirmation', async () => {
    const remembered: RememberedSplitProposal = {
      proposalId: 'sample-proposal',
      version: 1,
      factId: 'sample-fact',
      fact: 'Hosting goes under Subscriptions.',
      preview: [
        {
          kind: 'payment',
          transactionId: 'sample-payment',
          date: '2026-11-23',
          description: 'Sample hosting',
          total: { minor: 1200, currency: 'LKR' },
          shares: [],
          myShare: {
            categoryId: 'sample-category',
            categoryName: 'Subscriptions',
            amount: { minor: 1200, currency: 'LKR' },
          },
        },
      ],
    };
    const target: PickerTarget = {
      prompt: 'What was the payment for?',
      tabs: ['category'],
      subject: null,
      alwaysRule: false,
      ai: { questionId: 'sample-question', remembered },
    };
    const pending = deferred<ActionResult<ConfirmResult>>();
    const confirm = vi.spyOn(actions, 'confirmProposalAction').mockReturnValueOnce(pending.promise);
    const onOpenChange = vi.fn<(open: boolean) => void>();
    const onAnswer = vi.fn<() => void>();
    const router = {
      back: vi.fn<() => void>(),
      forward: vi.fn<() => void>(),
      refresh: vi.fn<() => void>(),
      hmrRefresh: vi.fn<() => void>(),
      push: vi.fn<() => void>(),
      replace: vi.fn<() => void>(),
      prefetch: vi.fn<() => void>(),
      bfcacheId: 'sample-cache',
    };
    const sheet = () => (
      // oxlint-disable-next-line react/jsx-no-constructed-context-values -- one router value per scenario
      <AppRouterContext.Provider value={router}>
        <SomethingElseSheet
          target={target}
          picker={null}
          onOpenChange={onOpenChange}
          onAnswer={onAnswer}
          today="2026-12-04"
        />
      </AppRouterContext.Provider>
    );
    const shrink = testViewport();
    render(sheet());
    expect(screen.getByRole('dialog').dataset.slot).toBe('sheet-content');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(confirm).toHaveBeenCalledWith({ proposalId: remembered.proposalId, version: remembered.version });
    await act(async () => {
      shrink();
    });
    await act(async () => {
      pending.resolve({
        ok: true,
        data: {
          proposalId: remembered.proposalId,
          created: [],
          changed: [],
          undo: { proposalId: remembered.proposalId, version: remembered.version },
        },
      });
    });
    expect(screen.getByRole('dialog').dataset.slot).toBe('drawer-content');
    await expect(screen.findByRole('button', { name: 'Undo' })).resolves.toBeDefined();
  });
});
