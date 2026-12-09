// @vitest-environment happy-dom
/**
 * The messages Nett couldn't read from senders the person added (D-131, D-132), listed newest first
 * under Bank SMS, each with Learn this wording (its behaviour: unread-bank-sms-row.test.tsx). Shown
 * only while format learning is on: off, there is no trigger at all. Nothing of it shows in the
 * public demo.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LEARNING_SENT } from '@nett/core/ai-disclosure.ts';
import { PURCHASE_SMS, PURCHASE_SMS_AGAIN } from '@nett/core/formats/fixtures/sms.ts';
import type { Loaded } from '@/lib/data/load';
import type { UnreadSms, UnreadSmsView } from '@/lib/settings/learn-sms';
import { stubViewport } from '@/lib/testing/sheet';
import { UnreadBankSms } from './unread-bank-sms';

const SAVINGS = '00000000-0000-4000-8000-000000000001';
const TODAY = '2026-11-16';
const ZONE = 'Asia/Colombo';

/** Newest first, as the server lists them. */
const NEWER: UnreadSms = {
  originalId: '00000000-0000-4000-8000-0000000000a1',
  sender: 'SAMPLEBNK',
  receivedAt: '2026-11-16T03:36:00.000Z',
  text: PURCHASE_SMS_AGAIN,
  accountId: SAVINGS,
};
const OLDER: UnreadSms = {
  originalId: '00000000-0000-4000-8000-0000000000a2',
  sender: 'SAMPLEBNK',
  receivedAt: '2026-11-14T09:06:10.000Z',
  text: PURCHASE_SMS,
  accountId: SAVINGS,
};

const LIST = 'Messages Nett couldn’t read';

function on(messages: UnreadSms[]): Loaded<UnreadSmsView> {
  return { ok: true, data: { learningOn: true, messages } };
}

function failed(): Loaded<UnreadSmsView> {
  return {
    ok: false,
    error: {
      code: 'unexpected',
      title: 'Something went wrong',
      message: 'Nett could not finish this. Try again in a moment.',
      retryable: true,
    },
  };
}

function show(loaded: Loaded<UnreadSmsView>, demo = false) {
  return render(<UnreadBankSms loaded={loaded} demo={demo} today={TODAY} timeZone={ZONE} />);
}

/** Each listed message: its first line (sender, when it arrived) and its text. */
function listed(): string[][] {
  const list = screen.queryByRole('list', { name: LIST });
  if (list === null) return [];
  return within(list)
    .getAllByRole('listitem')
    .map((item) => [
      item.querySelector('p')?.textContent ?? '',
      item.querySelector('blockquote')?.textContent ?? '',
    ]);
}

/** ErrorState's Try again refreshes through the app router. */
function testRouter() {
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

describe('<UnreadBankSms> (the messages Nett couldn’t read, to learn their wording, D-131)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('lists each message nothing read, newest first: its sender, when it arrived and its text', () => {
    stubViewport(true);
    show(on([NEWER, OLDER]));
    expect(screen.getByRole('heading', { name: LIST })).toBeDefined();
    expect(listed()).toStrictEqual([
      ['SAMPLEBNK received 16 Nov, 9:06 AM', PURCHASE_SMS_AGAIN],
      ['SAMPLEBNK received 14 Nov, 2:36 PM', PURCHASE_SMS],
    ]);
    const learn = [
      screen.getByRole('button', { name: 'Learn this wording (SAMPLEBNK, received 16 Nov, 9:06 AM)' }),
      screen.getByRole('button', { name: 'Learn this wording (SAMPLEBNK, received 14 Nov, 2:36 PM)' }),
    ];
    expect(learn.map((button) => button.textContent)).toStrictEqual([
      'Learn this wording',
      'Learn this wording',
    ]);
  });

  it('says what learning is and what it sends to OpenAI, in the disclosure’s own words', () => {
    stubViewport(true);
    show(on([NEWER]));
    expect(
      screen.getByText(
        'These came from senders you added, in a wording Nett hasn’t learned yet. Nett can learn a wording with AI from one of them, then read the bank’s messages in it by itself.',
      ),
    ).toBeDefined();
    expect(screen.getByText(LEARNING_SENT.messages)).toBeDefined();
  });

  it('takes the refreshed page’s list: a message Nett has read leaves it', () => {
    stubViewport(true);
    const { rerender } = show(on([NEWER, OLDER]));
    expect(listed()).toHaveLength(2);
    rerender(<UnreadBankSms loaded={on([OLDER])} demo={false} today={TODAY} timeZone={ZONE} />);
    expect(listed()).toStrictEqual([['SAMPLEBNK received 14 Nov, 2:36 PM', PURCHASE_SMS]]);
  });

  it('renders nothing while learning is off, even when given messages: there is no trigger', () => {
    stubViewport(true);
    const { container } = show({ ok: true, data: { learningOn: false, messages: [NEWER] } });
    expect(container.innerHTML).toBe('');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders nothing when every message was read', () => {
    stubViewport(true);
    const { container } = show(on([]));
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing in the public demo, where Bank SMS capture is off', () => {
    stubViewport(true);
    const { container } = show(on([NEWER]), true);
    expect(container.innerHTML).toBe('');
  });

  it('says so in place when the messages could not be loaded, and offers nothing to learn', () => {
    stubViewport(true);
    const router = testRouter();
    render(
      <AppRouterContext.Provider value={router}>
        <UnreadBankSms loaded={failed()} demo={false} today={TODAY} timeZone={ZONE} />
      </AppRouterContext.Provider>,
    );
    expect(screen.getByRole('alert').textContent).toContain('Something went wrong');
    expect(screen.queryByRole('button', { name: /^Learn this wording/u })).toBeNull();
  });
});
