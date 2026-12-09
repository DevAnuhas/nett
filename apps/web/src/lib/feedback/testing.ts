/**
 * Toast helpers for tests: find a toast on the page, a refusal that carries amounts and the runs its
 * toast keeps whole, and clear every toast between tests. Here because lib/feedback is the one
 * place that may import sonner (the lint rule `no-restricted-imports`).
 */
import { act, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { toast } from 'sonner';
import type { ActionResult } from '@/lib/data/result';
import { wholeRuns } from '@/lib/testing/whole-runs';

/**
 * The toast (sonner's list item) whose words include `text`, once it is on the page. Waits for that
 * toast in particular: an earlier test's toast may still be leaving.
 */
export async function toastSaying(text: string): Promise<HTMLElement> {
  return vi.waitFor(() => {
    const item = screen.queryAllByRole('listitem').find((li) => li.textContent.includes(text));
    if (item === undefined) throw new Error(`no toast saying ${text}`);
    return item;
  });
}

/** Clears every toast, for an afterEach: sonner keeps its toasts in one store across tests. */
export async function dismissToasts(): Promise<void> {
  await act(async () => {
    toast.dismiss();
  });
}

const REFUSAL_TITLE = 'Rs 12,345,678.90 is more than Nett takes';

/** The amounts in `refusalWithAmounts`, each of which its toast must keep whole. */
export const REFUSAL_AMOUNTS: readonly string[] = ['Rs 12,345,678.90', 'Rs 9,999,999.99'];

/** A refusal with an amount in its title and in its words, as a server refusal may carry. */
export function refusalWithAmounts<T>(): ActionResult<T> {
  return {
    ok: false,
    error: {
      code: 'unexpected',
      title: REFUSAL_TITLE,
      message: 'Nett takes at most Rs 9,999,999.99 at a time.',
      retryable: false,
    },
  };
}

/** The runs kept whole in the toast that shows `refusalWithAmounts`, once it is on the page. */
export async function refusalToastRuns(): Promise<(string | null)[]> {
  return wholeRuns(await toastSaying(REFUSAL_TITLE));
}
