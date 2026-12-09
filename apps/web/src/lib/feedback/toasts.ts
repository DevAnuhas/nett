/**
 * Nett's toasts in one place (UI run 6). Any toast that offers an action (Undo, View) stays up for
 * ACTION_TOAST_MS so there is time to read it and reach the button: the owner's rule is ≥ 8 s.
 * Sonner also pauses the timer while the toast is hovered or the page is hidden.
 *
 * Every toast goes through these helpers, so each amount in it stays whole: outside lib/feedback, only
 * the Toaster itself and the design page may import sonner (lint: no-restricted-imports).
 */
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import type { ExternalToast } from 'sonner';
import { MoneyProse } from '@/components/nett/money-prose';

export const ACTION_TOAST_MS = 10_000;

export interface ToastAction {
  label: string;
  onClick: () => void;
}

/** Sonner options: a toast with an action lasts ACTION_TOAST_MS, a plain one sonner's default. */
export function toastOptions(description?: string, action?: ToastAction): ExternalToast {
  if (action === undefined) return { description };
  return { description, action, duration: ACTION_TOAST_MS };
}

/**
 * A toast's words with each amount kept whole on one line ("Ama paid you Rs 2,000.00"): a toast is
 * narrow on a phone. The text is unchanged, so what is read and found is exactly the words.
 */
function toastWords(text: string): ReactNode {
  return createElement(MoneyProse, { text });
}

/** What just happened, with an action ("View") or none. */
export function showToast(message: string, description?: string, action?: ToastAction): void {
  const options = toastOptions(description, action);
  toast(toastWords(message), {
    ...options,
    description: description === undefined ? undefined : toastWords(description),
  });
}

/** A change that can be taken back: Undo for ACTION_TOAST_MS. */
export function undoToast(message: string, onUndo: () => void, description?: string): void {
  showToast(message, description, { label: 'Undo', onClick: onUndo });
}

/**
 * A refusal the person can get past (a likely bank feed duplicate, D-128): its words, and the one
 * action that sends it again, saying so. Lasts ACTION_TOAST_MS like any action.
 */
export function overrideToast(
  error: { title: string; message: string },
  label: string,
  onOverride: () => void,
): void {
  showToast(error.title, error.message, { label, onClick: onOverride });
}

/** A refusal, in the error's own words. */
export function problemToast(error: { title: string; message: string }): void {
  showToast(error.title, error.message);
}
