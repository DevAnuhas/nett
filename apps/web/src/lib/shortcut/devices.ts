import type { DeviceView } from '@nett/server/contracts.ts';

export interface GuideDevice {
  id: string;
  name: string;
}

/** The devices the Shortcut guide can set up (active only), and which one `?device=` asks for. */
export function guideDevices(
  views: readonly DeviceView[],
  wanted?: string | string[],
): { devices: GuideDevice[]; initialDeviceId: string | null } {
  const devices = views.filter((d) => d.revokedAt === null).map((d) => ({ id: d.id, name: d.name }));
  const id = typeof wanted === 'string' ? wanted : null;
  return { devices, initialDeviceId: devices.some((d) => d.id === id) ? id : null };
}
