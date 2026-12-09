// @vitest-environment happy-dom
/**
 * Nett Capture's Bank SMS: where the senders a person binds to an account show by default (D-132),
 * and, in the public demo, where Bank SMS capture is off, nothing of them.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BankSmsCapture } from '@nett/server/contracts-capture.ts';
import type { Loaded } from '@/lib/data/load';
import type { SmsSendersView } from '@/lib/settings/sms-senders';
import { stubViewport } from '@/lib/testing/sheet';
import { CaptureSection } from './capture-section';

const NO_CAPTURE: BankSmsCapture = { devices: [], lastCaptureAt: null, lastTestAt: null };
const SAVINGS = { id: '00000000-0000-4000-8000-000000000001', name: 'Sample savings' };

function oneSender(): Loaded<SmsSendersView> {
  return {
    ok: true,
    data: {
      senders: [{ sender: 'SAMPLEBNK', accountId: SAVINGS.id, accountName: SAVINGS.name, archived: false }],
      accounts: [SAVINGS],
    },
  };
}

describe('<CaptureSection> with the senders', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('offers adding a sender under Bank SMS', () => {
    stubViewport(true);
    render(
      <CaptureSection capture={NO_CAPTURE} timeZone="Asia/Colombo" demo={false} smsSenders={oneSender()} />,
    );
    expect(screen.getByRole('textbox', { name: 'Sender' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Remove sender SAMPLEBNK' })).toBeDefined();
    // Where focus goes once the last sender is removed (lib/focus-after-removal.ts).
    expect(screen.getByRole('heading', { name: 'Nett Capture' }).getAttribute('tabindex')).toBe('-1');
  });

  it('offers nothing about senders in the public demo, and says capture is off', () => {
    stubViewport(true);
    render(<CaptureSection capture={NO_CAPTURE} timeZone="Asia/Colombo" demo smsSenders={oneSender()} />);
    expect(screen.getByText('Bank SMS capture is off in the public demo.')).toBeDefined();
    expect(screen.queryByText('SAMPLEBNK')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryAllByRole('button')).toStrictEqual([]);
  });
});
