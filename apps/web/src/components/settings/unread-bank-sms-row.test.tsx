// @vitest-environment happy-dom
/**
 * Learn this wording, on one message Nett couldn't read (D-131): it asks the action to learn that
 * message's wording by the message's id, is busy until the action answers, says what learning did
 * in a toast, and shows a refusal in the message's own row.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PURCHASE_SMS, PURCHASE_SMS_AGAIN } from '@nett/core/formats/fixtures/sms.ts';
import { Toaster } from '@/components/ui/sonner';
import { dismissToasts } from '@/lib/feedback/testing';
import type { ActionResult } from '@/lib/data/result';
import type { LearnSmsResult, UnreadSms } from '@/lib/settings/learn-sms';
import { deferred } from '@/lib/testing/deferred';
import { stubViewport } from '@/lib/testing/sheet';
import { UnreadBankSmsRow } from './unread-bank-sms-row';

const SAVINGS = '00000000-0000-4000-8000-000000000001';

const FIRST: UnreadSms = {
  originalId: '00000000-0000-4000-8000-0000000000a1',
  sender: 'SAMPLEBNK',
  receivedAt: '2026-11-16T03:36:00.000Z',
  text: PURCHASE_SMS_AGAIN,
  accountId: SAVINGS,
};
const SECOND: UnreadSms = {
  originalId: '00000000-0000-4000-8000-0000000000a2',
  sender: 'SAMPLEBNK',
  receivedAt: '2026-11-14T09:06:10.000Z',
  text: PURCHASE_SMS,
  accountId: SAVINGS,
};

const LEARN_FIRST = 'Learn this wording (SAMPLEBNK, received 16 Nov, 9:06 AM)';
const LEARN_SECOND = 'Learn this wording (SAMPLEBNK, received 14 Nov, 2:36 PM)';

const LEARNED: ActionResult<LearnSmsResult> = {
  ok: true,
  data: { status: 'learned', outcome: 'estimated', transactionId: null, failure: null },
};

const UNAVAILABLE: ActionResult<LearnSmsResult> = {
  ok: false,
  error: {
    code: 'ai_unavailable',
    title: 'Wording not learned',
    message: 'Nett couldn’t learn this wording now. The message stays as it is. Try again later.',
    retryable: false,
  },
};

type LearnAction = (originalId: unknown) => Promise<ActionResult<LearnSmsResult>>;

/** Both messages, as the list holds them, with the toasts' region. */
function show(learnAction: LearnAction): void {
  render(
    <>
      <ul>
        {[FIRST, SECOND].map((message) => (
          <UnreadBankSmsRow
            key={message.originalId}
            message={message}
            today="2026-11-16"
            timeZone="Asia/Colombo"
            learnAction={learnAction}
          />
        ))}
      </ul>
      <Toaster />
    </>,
  );
}

async function click(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

describe('<UnreadBankSmsRow> (Learn this wording, D-131)', () => {
  afterEach(async () => {
    await dismissToasts();
    cleanup();
    vi.unstubAllGlobals();
  });

  it('asks the action to learn that message’s wording, by its id, and says what it did', async () => {
    stubViewport(true);
    const learnAction = vi.fn<LearnAction>(async () => LEARNED);
    show(learnAction);
    await click(LEARN_SECOND);
    expect(learnAction.mock.calls).toStrictEqual([[SECOND.originalId]]);
    await expect(screen.findByText('Wording learned')).resolves.toBeDefined();
    expect(screen.getByText('Nett reads messages like this one by itself from now on.')).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is busy while Nett learns, and cannot be asked twice', async () => {
    stubViewport(true);
    const answer = deferred<ActionResult<LearnSmsResult>>();
    const learnAction = vi.fn<LearnAction>(async () => answer.promise);
    show(learnAction);
    await click(LEARN_FIRST);
    const button = screen.getByRole('button', { name: LEARN_FIRST });
    expect([button.getAttribute('aria-busy'), button.hasAttribute('disabled')]).toStrictEqual(['true', true]);
    await click(LEARN_FIRST);
    expect(learnAction.mock.calls).toStrictEqual([[FIRST.originalId]]);
    await act(async () => {
      answer.resolve(LEARNED);
    });
    expect(screen.getByRole('button', { name: LEARN_FIRST }).hasAttribute('disabled')).toBe(false);
  });

  it('shows a refusal in the message’s own row, and clears it when asked again', async () => {
    stubViewport(true);
    const learnAction = vi.fn<LearnAction>(async () => UNAVAILABLE);
    show(learnAction);
    await click(LEARN_FIRST);
    const [first, second] = screen.getAllByRole('listitem');
    expect(within(first!).getByRole('alert').textContent).toBe(
      'Nett couldn’t learn this wording now. The message stays as it is. Try again later.',
    );
    expect(within(second!).queryByRole('alert')).toBeNull();
    learnAction.mockResolvedValueOnce(LEARNED);
    await click(LEARN_FIRST);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(learnAction.mock.calls).toStrictEqual([[FIRST.originalId], [FIRST.originalId]]);
  });
});
