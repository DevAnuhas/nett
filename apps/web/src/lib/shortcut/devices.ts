import type { DeviceView } from '@nett/server/contracts.ts';

export interface GuideDevice {
  id: string;
  name: string;
}

export interface GuideDevices {
  /** Active devices, in the order given. */
  devices: GuideDevice[];
  /** `?device=`, when it names an active device. */
  initialDeviceId: string | null;
  /**
   * The device "Add the Nett Shortcut" sets up by re-issuing its token, so a setup makes exactly one
   * device (D-056): only the device the link names (Settings → Set up the Shortcut), and only when
   * no shortcut has used it yet. Null, always without a link: the button makes a new device. An
   * unused device is not enough: another phone may be about to use its token.
   */
  setupDeviceId: string | null;
}

/** The linked device, if no shortcut has used it yet. Nothing without a link. */
function deviceToSetUp(linked: DeviceView | null): DeviceView | null {
  return linked !== null && linked.lastUsedAt === null ? linked : null;
}

/** The devices the Shortcut guide can set up (active only), and which ones `?device=` asks for. */
export function guideDevices(views: readonly DeviceView[], wanted?: string | string[]): GuideDevices {
  const active = views.filter((d) => d.revokedAt === null);
  const linked = typeof wanted === 'string' ? (active.find((d) => d.id === wanted) ?? null) : null;
  const setup = deviceToSetUp(linked);
  return {
    devices: active.map((d) => ({ id: d.id, name: d.name })),
    initialDeviceId: linked?.id ?? null,
    setupDeviceId: setup?.id ?? null,
  };
}
