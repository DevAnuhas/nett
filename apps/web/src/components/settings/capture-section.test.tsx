// @vitest-environment happy-dom
/**
 * Nett Capture's Bank SMS: where the senders a person binds to an account show by default (D-132),
 * and, while format learning is on, the messages Nett couldn't read from them (D-131); in the
 * public demo, where Bank SMS capture is off, nothing of either.
 */
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PURCHASE_SMS } from '@nett/core/formats/fixtures/sms.ts';
import type { BankSmsCapture } from '@nett/server/contracts-capture.ts';
import type { Loaded } from '@/lib/data/load';
import { LEARNING_OFF } from '@/lib/settings/learn-sms';
import type { UnreadSmsView } from '@/lib/settings/learn-sms';
import type { SmsSendersView } from '@/lib/settings/sms-senders';
import { afterSheetTest, stubViewport } from '@/lib/testing/sheet';
import { CaptureSection } from './capture-section';

const NO_CAPTURE: BankSmsCapture = { devices: [], lastCaptureAt: null, lastTestAt: null };
const SAVINGS = { id: '00000000-0000-4000-8000-000000000001', name: 'Sample savings' };

const OFF: Loaded<UnreadSmsView> = { ok: true, data: LEARNING_OFF };

function oneUnread(): Loaded<UnreadSmsView> {
  return {
    ok: true,
    data: {
      learningOn: true,
      messages: [
        {
          originalId: '00000000-0000-4000-8000-0000000000a1',
          sender: 'SAMPLEBNK',
          receivedAt: '2026-11-14T09:06:10.000Z',
          text: PURCHASE_SMS,
          accountId: SAVINGS.id,
        },
      ],
    },
  };
}

function oneSender(): Loaded<SmsSendersView> {
  return {
    ok: true,
    data: {
      senders: [{ sender: 'SAMPLEBNK', accountId: SAVINGS.id, accountName: SAVINGS.name, archived: false }],
      accounts: [SAVINGS],
    },
  };
}

/** One phone that sent `securityDroppedCount` security messages Nett dropped (D-132). */
function phoneWithDrops(securityDroppedCount: number): BankSmsCapture {
  return {
    devices: [
      {
        id: '00000000-0000-4000-8000-0000000000d1',
        name: 'Sample phone',
        status: 'received',
        lastCaptureAt: null,
        lastTestAt: null,
        unrecognisedCount: 0,
        securityDroppedCount,
      },
    ],
    lastCaptureAt: null,
    lastTestAt: null,
  };
}

describe('<CaptureSection> with the senders', () => {
  // Its sender rows carry Remove confirmations: settle focus in case a test opens one.
  afterEach(afterSheetTest);

  it('offers adding a sender under Bank SMS', () => {
    stubViewport(true);
    render(
      <CaptureSection
        capture={NO_CAPTURE}
        timeZone="Asia/Colombo"
        today="2026-11-16"
        demo={false}
        smsSenders={oneSender()}
        unreadSms={OFF}
      />,
    );
    expect(screen.getByRole('textbox', { name: 'Sender' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Remove sender SAMPLEBNK' })).toBeDefined();
    // Where focus goes once the last sender is removed (lib/focus-after-removal.ts).
    expect(screen.getByRole('heading', { name: 'Nett Capture' }).getAttribute('tabindex')).toBe('-1');
  });

  it('lists the messages Nett couldn’t read under Bank SMS while learning is on, and none while it is off', () => {
    stubViewport(true);
    const { rerender } = render(
      <CaptureSection
        capture={NO_CAPTURE}
        timeZone="Asia/Colombo"
        today="2026-11-16"
        demo={false}
        smsSenders={oneSender()}
        unreadSms={oneUnread()}
      />,
    );
    expect(screen.getByRole('list', { name: 'Messages Nett couldn’t read' })).toBeDefined();
    expect(
      screen.getByRole('button', { name: 'Learn this wording (SAMPLEBNK, received 14 Nov, 2:36 PM)' }),
    ).toBeDefined();
    rerender(
      <CaptureSection
        capture={NO_CAPTURE}
        timeZone="Asia/Colombo"
        today="2026-11-16"
        demo={false}
        smsSenders={oneSender()}
        unreadSms={OFF}
      />,
    );
    expect(screen.queryByRole('list', { name: 'Messages Nett couldn’t read' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Learn this wording/u })).toBeNull();
  });

  it('counts a phone’s security messages Nett didn’t keep, only when there are some (D-132)', () => {
    stubViewport(true);
    const { rerender } = render(
      <CaptureSection
        capture={phoneWithDrops(2)}
        timeZone="Asia/Colombo"
        today="2026-11-16"
        demo={false}
        smsSenders={oneSender()}
        unreadSms={OFF}
      />,
    );
    expect(screen.getByText('Security messages Nett didn’t keep').nextElementSibling?.textContent).toBe('2');
    rerender(
      <CaptureSection
        capture={phoneWithDrops(0)}
        timeZone="Asia/Colombo"
        today="2026-11-16"
        demo={false}
        smsSenders={oneSender()}
        unreadSms={OFF}
      />,
    );
    expect(screen.queryByText('Security messages Nett didn’t keep')).toBeNull();
  });

  it('offers nothing about senders in the public demo, and says capture is off', () => {
    stubViewport(true);
    render(
      <CaptureSection
        capture={NO_CAPTURE}
        timeZone="Asia/Colombo"
        today="2026-11-16"
        demo
        smsSenders={oneSender()}
        unreadSms={oneUnread()}
      />,
    );
    expect(screen.getByText('Bank SMS capture is off in the public demo.')).toBeDefined();
    expect(screen.queryByText('SAMPLEBNK')).toBeNull();
    expect(screen.queryByText(PURCHASE_SMS)).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryAllByRole('button')).toStrictEqual([]);
  });
});
