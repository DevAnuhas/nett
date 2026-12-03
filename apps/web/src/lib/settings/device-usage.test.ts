import { describe, expect, it } from 'vitest';
import type { DeviceView } from '@nett/server/contracts.ts';
import { deviceUsage } from './device-usage';

const ZONE = 'Asia/Colombo';
const TODAY = '2026-12-04';

function device(lastUsedAt: string | null, smsCount = 0): DeviceView {
  return {
    id: '0b3f1c2e-0010-4000-8000-0000000000d1',
    name: 'iPhone 14 Pro',
    tokenPrefix: 'nett_dev_AbC',
    createdAt: '2026-12-03T21:00:00+05:30',
    lastUsedAt,
    revokedAt: null,
    smsCount,
  };
}

// "Which token does my shortcut use?" is answered from the device's own last use (any request its
// token made, test alerts included), never guessed.
describe('deviceUsage', () => {
  it('says the shortcut uses a device it has sent with, and when it was last seen', () => {
    expect(deviceUsage(device('2026-12-04T09:04:00.000Z', 12), TODAY, ZONE)).toStrictEqual({
      used: true,
      status: 'Used by your shortcut · last seen 4 Dec, 2:34 PM',
      detail: '12 SMS · Token nett_dev_AbC…',
    });
  });

  it('dates the last use in the owner’s time zone, not UTC', () => {
    // 20:30 UTC on 3 Dec is 2:00 AM on 4 Dec in Colombo.
    expect(deviceUsage(device('2026-12-03T20:30:00.000Z'), TODAY, ZONE).status).toBe(
      'Used by your shortcut · last seen 4 Dec, 2:00 AM',
    );
  });

  it('says plainly when no shortcut has used a device yet', () => {
    expect(deviceUsage(device(null), TODAY, ZONE)).toStrictEqual({
      used: false,
      status: 'Not used by your shortcut yet',
      detail: '0 SMS · Token nett_dev_AbC…',
    });
  });

  it('adds the year to a last use in another year', () => {
    expect(deviceUsage(device('2025-12-30T04:00:00.000Z'), TODAY, ZONE).status).toBe(
      'Used by your shortcut · last seen 30 Dec 2025, 9:30 AM',
    );
  });
});
