// @vitest-environment happy-dom
/**
 * A refusal while adding an account in setup, or moving on to the next step, shows in a toast that
 * keeps its amounts whole: both go through problemToast (lib/feedback), never sonner directly.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { Toaster } from '@/components/ui/sonner';
// oxlint-disable-next-line import/no-namespace -- spy on the already-loaded action without replacing its module
import * as accounts from '@/lib/actions/accounts';
// oxlint-disable-next-line import/no-namespace -- spy on the already-loaded action without replacing its module
import * as settings from '@/lib/actions/settings';
import { dismissToasts, REFUSAL_AMOUNTS, refusalToastRuns, refusalWithAmounts } from '@/lib/feedback/testing';
import { stubViewport } from '@/lib/testing/sheet';
import { AddAccount } from './add-account';
import { OnboardingFooter } from './onboarding-footer';

/** Setup's choices: one synthetic bank, no cards or wallets. */
function institutions() {
  return {
    bank: [
      {
        code: 'sample',
        name: 'Sample Bank',
        shortCode: 'SMP',
        kind: 'bank' as const,
        aliases: [],
        logo: null,
      },
    ],
    credit_card: [],
    wallet: [],
  };
}

/** Types `value` into the field named `name`. */
function type(name: string, value: string): void {
  fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
}

/** A router whose every move is a spy: the footer pushes to the next step only when it saves. */
function routerStub() {
  return {
    back: vi.fn<() => void>(),
    forward: vi.fn<() => void>(),
    refresh: vi.fn<() => void>(),
    hmrRefresh: vi.fn<() => void>(),
    push: vi.fn<() => void>(),
    replace: vi.fn<() => void>(),
    prefetch: vi.fn<() => void>(),
    bfcacheId: 'sample-cache',
  };
}

describe('setup refusals in a toast', () => {
  afterEach(async () => {
    await dismissToasts();
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('adding an account keeps the amounts in its refusal whole', async () => {
    vi.spyOn(accounts, 'createAccountAction').mockResolvedValue(refusalWithAmounts());
    render(<Toaster />);
    stubViewport(true);
    render(<AddAccount institutions={institutions()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('combobox', { name: 'Bank' }));
    });
    const bank = await screen.findByRole('option', { name: /Sample Bank/u });
    await act(async () => {
      fireEvent.click(bank);
    });
    type('Account name', 'Sample Everyday');
    type('Account number', '1234567890');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save account' }));
    });
    await expect(refusalToastRuns()).resolves.toStrictEqual(REFUSAL_AMOUNTS);
  });

  it('moving on to the next step keeps the amounts in its refusal whole, and stays on this step', async () => {
    vi.spyOn(settings, 'updateProfileAction').mockResolvedValue(refusalWithAmounts());
    const router = routerStub();
    render(<Toaster />);
    render(
      <AppRouterContext.Provider value={router}>
        <OnboardingFooter step="accounts" trackFromDefault={null} />
      </AppRouterContext.Provider>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    });
    await expect(refusalToastRuns()).resolves.toStrictEqual(REFUSAL_AMOUNTS);
    expect(router.push).not.toHaveBeenCalled();
  });
});
