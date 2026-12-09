// @vitest-environment happy-dom
/**
 * Toasts keep each amount whole on one line ("Ama paid you Rs 2,000.00", a bank feed refusal with
 * Add anyway or Move anyway): a toast is narrow on a phone. The words are unchanged.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';
import { overrideToast, showToast } from './toasts';

function noop(): void {
  // Not pressed here.
}

function wholeRuns(root: ParentNode): (string | null)[] {
  return [...root.querySelectorAll('span.whitespace-nowrap')].map((el) => el.textContent);
}

/**
 * The toast (sonner's list item) whose words include `text`, once it is on the page. Waits for that
 * toast in particular: an earlier test's toast may still be leaving.
 */
async function toastSaying(text: string): Promise<HTMLElement> {
  return vi.waitFor(() => {
    const item = screen.queryAllByRole('listitem').find((li) => li.textContent.includes(text));
    if (item === undefined) throw new Error(`no toast saying ${text}`);
    return item;
  });
}

describe('toast words', () => {
  afterEach(async () => {
    await act(async () => {
      toast.dismiss();
    });
    cleanup();
  });

  it('keeps the amount in a settle toast whole', async () => {
    render(<Toaster />);
    await act(async () => {
      showToast('Ama paid you Rs 12,345,678.90');
    });
    const item = await toastSaying('Ama paid you Rs 12,345,678.90');
    expect(wholeRuns(item)).toStrictEqual(['Rs 12,345,678.90']);
  });

  it('keeps the amounts in a refusal with Add anyway whole, in its title and its words', async () => {
    render(<Toaster />);
    await act(async () => {
      overrideToast(
        {
          title: 'Rs 4,500.00 may already be in',
          message: 'The bank feed added Rs 4,500.00 at SAMPLE STORE on 3 Dec.',
        },
        'Add anyway',
        noop,
      );
    });
    const item = await toastSaying('Rs 4,500.00 may already be in');
    expect(wholeRuns(item)).toStrictEqual(['Rs 4,500.00', 'Rs 4,500.00']);
  });
});
