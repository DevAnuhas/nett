/** The Shortcut guide's devices: which is selected, which step 1 sets up, the token made here. */
import { useCallback, useMemo, useState } from 'react';
import type { CreatedSecret, DeviceView } from '@nett/server/contracts.ts';
import type { GuideDevice } from './devices';

export interface GuideDevicesInput {
  devices: readonly GuideDevice[];
  initialDeviceId: string | null;
  /** The device step 1 sets up by re-issuing its token: only ever the linked one (`guideDevices`). */
  setupDeviceId: string | null;
}

export interface GuideDevicesState {
  devices: readonly GuideDevice[];
  selectedId: string | null;
  select: (id: string) => void;
  /** The selected device. */
  device: GuideDevice | null;
  /** The device "Add the Nett Shortcut" re-issues; null makes a new one. */
  setupDevice: GuideDevice | null;
  /** The selected device's token, when it was made on this page (shown once). */
  token: string | null;
  takenNames: readonly string[];
  /** A device made, or a token re-issued, on this page. */
  handleCreated: (secret: CreatedSecret<DeviceView>) => void;
}

export function useGuideDevices(input: GuideDevicesInput): GuideDevicesState {
  const [devices, setDevices] = useState(input.devices);
  const [selectedId, setSelectedId] = useState(
    input.initialDeviceId ?? input.setupDeviceId ?? input.devices[0]?.id ?? null,
  );
  const [created, setCreated] = useState<{ deviceId: string; token: string } | null>(null);
  // A new device, or a new token for the linked one: selected, with its token. It never becomes the
  // device a later tap re-issues; only the link names that one (D-056).
  const handleCreated = useCallback((secret: CreatedSecret<DeviceView>) => {
    const made = { id: secret.item.id, name: secret.item.name };
    setDevices((list) => [made, ...list.filter((d) => d.id !== made.id)]);
    setSelectedId(made.id);
    setCreated({ deviceId: made.id, token: secret.token });
  }, []);
  const takenNames = useMemo(() => devices.map((d) => d.name), [devices]);
  return {
    devices,
    selectedId,
    select: setSelectedId,
    device: devices.find((d) => d.id === selectedId) ?? null,
    setupDevice: devices.find((d) => d.id === input.setupDeviceId) ?? null,
    token: created !== null && created.deviceId === selectedId ? created.token : null,
    takenNames,
    handleCreated,
  };
}
