// @vitest-environment happy-dom
/**
 * The AI notice opens by itself after the page loads (it streams in with the person's profile). It
 * must never pop up over what the person has open: a modal sheet takes focus, which closed an open
 * bank picker mid-task (production, 9 Dec). It opens on arrival when nothing is open, else waits.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AI_DISCLOSURE } from '@nett/core/ai-disclosure.ts';
import { InstitutionPicker } from '@/components/institutions/institution-picker';
import type { InstitutionOption } from '@/lib/institutions/filter';
import { nextFrame } from '@/lib/testing/next-frame';
import { stubViewport } from '@/lib/testing/sheet';
import { AiConsentNotice } from './ai-consent-notice';

const BANKS: readonly InstitutionOption[] = [
  { code: 'boc', name: 'Bank of Ceylon', shortCode: 'BOC', kind: 'bank', aliases: [], logo: null },
  { code: 'sampath', name: 'Sampath Bank', shortCode: 'SAMPATH', kind: 'bank', aliases: [], logo: null },
];

/** Onboarding's bank picker, opened as the person (or a journey) opens it, its search focused. */
async function openBankPicker(): Promise<HTMLElement> {
  render(<InstitutionPicker kind="bank" options={BANKS} name="bankCode" />);
  await act(async () => {
    fireEvent.click(screen.getByRole('combobox', { name: 'Bank' }));
  });
  const search = await screen.findByRole('searchbox', { name: 'Search banks' });
  search.focus();
  return search;
}

async function mount(): Promise<void> {
  await act(async () => {
    render(<AiConsentNotice />);
  });
  await nextFrame();
}

function notice(): HTMLElement | null {
  return screen.queryByRole('dialog', { name: AI_DISCLOSURE.title });
}

describe('<AiConsentNotice>', () => {
  afterEach(async () => {
    cleanup();
    // An unmounted sheet gives focus back a tick later (Radix FocusScope): let that run here, so
    // it never lands in the next test.
    await act(async () => {
      // oxlint-disable-next-line promise/avoid-new -- the one way to let a timer run
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    });
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  it('opens when the person arrives and has nothing open', async () => {
    stubViewport(true);
    await mount();
    expect(notice()).not.toBeNull();
  });

  it('does not open over the open bank picker, which stays open with its search focused', async () => {
    stubViewport(true);
    const search = await openBankPicker();
    await mount();
    expect(notice()).toBeNull();
    expect(screen.queryByRole('listbox')).not.toBeNull();
    expect(document.activeElement).toBe(search);
  });

  it('does not come back once it is closed', async () => {
    stubViewport(true);
    await mount();
    await act(async () => {
      fireEvent.keyDown(screen.getByRole('dialog', { name: AI_DISCLOSURE.title }), { key: 'Escape' });
    });
    // Let the next frame run: a notice that looked again would open in it.
    await nextFrame();
    expect(notice()).toBeNull();
  });
});
