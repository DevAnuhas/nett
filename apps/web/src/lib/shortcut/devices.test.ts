import { describe, expect, it } from 'vitest';
import type { DeviceView } from '@nett/server/contracts.ts';
import { guideDevices } from './devices';

interface DeviceShape {
  revokedAt?: string;
  lastUsedAt?: string;
  createdAt?: string;
}

function device(id: string, name: string, shape: DeviceShape = {}): DeviceView {
  return {
    id,
    name,
    tokenPrefix: 'nett_dev_test',
    createdAt: shape.createdAt ?? '2026-11-01T09:00:00+05:30',
    lastUsedAt: shape.lastUsedAt ?? null,
    revokedAt: shape.revokedAt ?? null,
    smsCount: 0,
  };
}

const A = '0b3f1c2e-0010-4000-8000-0000000000a1';
const B = '0b3f1c2e-0010-4000-8000-0000000000b2';
const GONE = '0b3f1c2e-0010-4000-8000-0000000000c3';
const REVOKED = { revokedAt: '2026-11-20T10:00:00+05:30' };
const HEARD = { lastUsedAt: '2026-11-21T10:00:00+05:30' };

describe('guideDevices', () => {
  it('lists active devices only, as id and name', () => {
    const views = [device(A, 'iPhone 15', HEARD), device(GONE, 'Old phone', REVOKED), device(B, 'iPad')];
    expect(guideDevices(views).devices).toStrictEqual([
      { id: A, name: 'iPhone 15' },
      { id: B, name: 'iPad' },
    ]);
  });

  it('starts on the device named in the link', () => {
    expect(guideDevices([device(A, 'iPhone 15'), device(B, 'iPad')], B).initialDeviceId).toBe(B);
  });

  it('ignores a link to a revoked, unknown or repeated device id', () => {
    const views = [device(A, 'iPhone 15'), device(GONE, 'Old phone', REVOKED)];
    expect(guideDevices(views, GONE).initialDeviceId).toBeNull();
    expect(guideDevices(views, '0b3f1c2e-0010-4000-8000-0000000000ff').initialDeviceId).toBeNull();
    expect(guideDevices(views, [A, A]).initialDeviceId).toBeNull();
  });

  it('copes with no devices at all', () => {
    expect(guideDevices([], A)).toStrictEqual({ devices: [], initialDeviceId: null, setupDeviceId: null });
  });
});

// One device per setup (D-056): "Add the Nett Shortcut" sets up the device the link names, when no
// shortcut has used it yet, instead of making a second one. Without a link it makes a new device.
describe('the device "Add the Nett Shortcut" sets up', () => {
  it('is the linked device, when no shortcut has used it yet (Settings → Set up the Shortcut)', () => {
    const views = [device(A, 'iPhone 14 Pro'), device(B, 'iPad', { createdAt: '2026-12-01T09:00:00+05:30' })];
    expect(guideDevices(views, A).setupDeviceId).toBe(A);
  });

  it('is none for a linked device a shortcut already uses: that token stays', () => {
    expect(guideDevices([device(A, 'iPhone 15', HEARD), device(B, 'iPad')], A).setupDeviceId).toBeNull();
  });

  // Another phone may be about to use an unused device's token: only the link may name it.
  it('is none without a link, even when a device has never sent anything', () => {
    const views = [
      device(A, 'iPhone 14 Pro', { createdAt: '2026-12-03T21:00:00+05:30' }),
      device(B, 'iPad', { createdAt: '2026-12-03T22:00:00+05:30' }),
    ];
    expect(guideDevices(views).setupDeviceId).toBeNull();
  });

  it('is none when every active device is in use: the button makes a new one', () => {
    const views = [device(A, 'iPhone 15', HEARD), device(GONE, 'Old phone', REVOKED)];
    expect(guideDevices(views).setupDeviceId).toBeNull();
  });
});
