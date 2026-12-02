import { describe, expect, it } from 'vitest';
import type { DeviceView } from '@nett/server/contracts.ts';
import { guideDevices } from './devices';

function device(id: string, name: string, revokedAt: string | null = null): DeviceView {
  return {
    id,
    name,
    tokenPrefix: 'nett_dev_test',
    createdAt: '2026-11-01T09:00:00+05:30',
    lastUsedAt: null,
    revokedAt,
    smsCount: 0,
  };
}

const A = '0b3f1c2e-0010-4000-8000-0000000000a1';
const B = '0b3f1c2e-0010-4000-8000-0000000000b2';
const GONE = '0b3f1c2e-0010-4000-8000-0000000000c3';

describe('guideDevices', () => {
  it('lists active devices only, as id and name', () => {
    const views = [
      device(A, 'iPhone 15'),
      device(GONE, 'Old phone', '2026-11-20T10:00:00+05:30'),
      device(B, 'iPad'),
    ];
    expect(guideDevices(views).devices).toStrictEqual([
      { id: A, name: 'iPhone 15' },
      { id: B, name: 'iPad' },
    ]);
  });

  it('starts on the device named in the link', () => {
    expect(guideDevices([device(A, 'iPhone 15'), device(B, 'iPad')], B).initialDeviceId).toBe(B);
  });

  it('ignores a link to a revoked, unknown or repeated device id', () => {
    const views = [device(A, 'iPhone 15'), device(GONE, 'Old phone', '2026-11-20T10:00:00+05:30')];
    expect(guideDevices(views, GONE).initialDeviceId).toBeNull();
    expect(guideDevices(views, '0b3f1c2e-0010-4000-8000-0000000000ff').initialDeviceId).toBeNull();
    expect(guideDevices(views, [A, A]).initialDeviceId).toBeNull();
  });

  it('copes with no devices at all', () => {
    expect(guideDevices([], A)).toStrictEqual({ devices: [], initialDeviceId: null });
  });
});
