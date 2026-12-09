// @vitest-environment happy-dom
/**
 * The AI notice opens by itself after the page loads (it streams in with the person's profile). It
 * must never pop up over what the person has open: a modal sheet takes focus, which closed an open
 * bank picker mid-task (production, 9 Dec). It opens on arrival when nothing is open, else waits.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AI_DISCLOSURE } from '@nett/core/ai-disclosure.ts';
import { nextFrame } from '@/lib/testing/next-frame';
import { stubViewport } from '@/lib/testing/sheet';
import { AiConsentNotice } from './ai-consent-notice';

/** An open bank picker, as the onboarding page shows it. */
function openPicker(): HTMLElement {
  const picker = document.createElement('div');
  picker.setAttribute('role', 'listbox');
  picker.setAttribute('aria-label', 'Bank');
  document.body.append(picker);
  return picker;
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

  it('does not open over an open picker, so the picker stays open and keeps focus', async () => {
    stubViewport(true);
    const picker = openPicker();
    const search = document.createElement('input');
    search.setAttribute('aria-label', 'Search banks');
    picker.append(search);
    search.focus();
    await mount();
    expect(notice()).toBeNull();
    expect(document.activeElement).toBe(search);
  });

  it('does not come back once it is closed', async () => {
    stubViewport(true);
    await mount();
    await act(async () => {
      fireEvent.keyDown(screen.getByRole('dialog', { name: AI_DISCLOSURE.title }), { key: 'Escape' });
    });
    expect(notice()).toBeNull();
  });
});
