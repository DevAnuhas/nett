import type { DeviceView } from '@nett/server/contracts.ts';

export interface GuideDevice {
  id: string;
  name: string;
  /** A shortcut has sent with its token: "Add the nett Shortcut" never replaces that token. */
  used: boolean;
}

export interface GuideDevices {
  /** Active devices, in the order given. */
  devices: GuideDevice[];
  /** `?device=`, when it names an active device. */
  initialDeviceId: string | null;
  /**
   * The device "Add the nett Shortcut" sets up by re-issuing its token, so a setup makes exactly one
   * device (D-054): the linked device when no shortcut has used it yet, else (without a link) the
   * newest active device no shortcut has used. Null: the button makes a new device.
   */
  setupDeviceId: string | null;
}

function newestFirst(a: DeviceView, b: DeviceView): number {
  return Date.parse(b.createdAt) - Date.parse(a.createdAt);
}

/** The linked device if no shortcut has used it; without a link, the newest one no shortcut has used. */
function deviceToSetUp(active: readonly DeviceView[], linked: DeviceView | null): DeviceView | null {
  if (linked !== null) return linked.lastUsedAt === null ? linked : null;
  return active.filter((d) => d.lastUsedAt === null).toSorted(newestFirst)[0] ?? null;
}

/** The devices the Shortcut guide can set up (active only), and which ones `?device=` asks for. */
export function guideDevices(views: readonly DeviceView[], wanted?: string | string[]): GuideDevices {
  const active = views.filter((d) => d.revokedAt === null);
  const linked = typeof wanted === 'string' ? (active.find((d) => d.id === wanted) ?? null) : null;
  const setup = deviceToSetUp(active, linked);
  return {
    devices: active.map((d) => ({ id: d.id, name: d.name, used: d.lastUsedAt !== null })),
    initialDeviceId: linked?.id ?? null,
    setupDeviceId: setup?.id ?? null,
  };
}
