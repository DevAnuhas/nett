/**
 * The error shape the UI renders. Server data functions and actions convert thrown errors into
 * this plain object (serialisable across the server/client boundary) so screens can show a
 * designed error state instead of a crash. Unknown errors never leak their message.
 */
import { NettError } from '@nett/server/errors.ts';
import type { NettErrorCode } from '@nett/server/errors.ts';

export type UiErrorCode = NettErrorCode | 'unexpected';

export interface UiError {
  code: UiErrorCode;
  title: string;
  message: string;
  /** Whether "Try again" can plausibly help. */
  retryable: boolean;
  /** A refusal the screen offers a way past (e.g. 'bank_feed_duplicate': Add anyway). Only when explained. */
  refusal?: string;
}

type Copy = Pick<UiError, 'title' | 'message'>;
export type UiErrorOverrides = Partial<Record<UiErrorCode, Copy>>;
/**
 * Copy for a refusal the use-case explains itself: a NettError whose message is written for people
 * (Undo's reasons). Undefined falls back to the overrides, then the generic copy for the code. An
 * explanation may name the refusal, when the screen has its own way past it.
 */
export type UiErrorExplain = (error: NettError) => (Copy & { refusal?: string }) | undefined;

const DEFAULTS: Record<UiErrorCode, Copy & { retryable: boolean }> = {
  not_implemented: {
    title: 'Not ready yet',
    message: 'This part of Nett is still being built. Nothing is wrong with your data.',
    retryable: false,
  },
  not_found: {
    title: 'Not found',
    message: 'This item does not exist, or it was removed.',
    retryable: false,
  },
  invalid_input: {
    title: 'Check the details',
    message: 'Something in the request was not valid. Check it and try again.',
    retryable: false,
  },
  permission_denied: {
    title: 'Not allowed',
    message: 'Your account cannot do this here.',
    retryable: false,
  },
  conflict: {
    title: 'Already changed',
    message: 'This changed somewhere else. Refresh to see the latest.',
    retryable: true,
  },
  unsupported: {
    title: 'Not supported',
    message: 'Nett cannot handle this yet.',
    retryable: false,
  },
  rate_limited: {
    title: 'Too many requests',
    message: 'Wait a minute, then try again.',
    retryable: true,
  },
  // The way forward is the question's own options, not "Try again" (docs/ai.md §9). Draft words.
  ai_unavailable: {
    title: 'AI isn’t available',
    message: 'Nett couldn’t work this out just now. Choose one of the answers instead.',
    retryable: false,
  },
  unexpected: {
    title: 'Something went wrong',
    message: 'Nett could not finish this. Try again in a moment.',
    retryable: true,
  },
};

export function toUiError(
  error: unknown,
  overrides: UiErrorOverrides = {},
  explain?: UiErrorExplain,
): UiError {
  const code: UiErrorCode = error instanceof NettError ? error.code : 'unexpected';
  const base = DEFAULTS[code];
  const explained = error instanceof NettError ? explain?.(error) : undefined;
  const copy = explained ?? overrides[code] ?? base;
  const shown = { code, title: copy.title, message: copy.message, retryable: base.retryable };
  return explained?.refusal === undefined ? shown : { ...shown, refusal: explained.refusal };
}

/**
 * A conflict the use-case marks with `detail.refusal` and words for people, shown in its words under
 * `title` and named, so the screen can offer its way past (e.g. 'bank_feed_duplicate', D-128).
 */
export function explainRefusal(refusal: string, title: string): UiErrorExplain {
  return (error: NettError) =>
    error.code === 'conflict' && error.detail?.refusal === refusal
      ? { title, message: error.message, refusal }
      : undefined;
}

export function uiError(code: UiErrorCode, overrides: UiErrorOverrides = {}): UiError {
  return toUiError(code === 'unexpected' ? null : new NettError(code, ''), overrides);
}

export function isUiError(value: unknown): value is UiError {
  if (typeof value !== 'object' || value === null) return false;
  const code: unknown = Reflect.get(value, 'code');
  return typeof code === 'string' && code in DEFAULTS && typeof Reflect.get(value, 'title') === 'string';
}
