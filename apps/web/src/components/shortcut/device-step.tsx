'use client';
import { useCallback, useMemo } from 'react';
import type { ChangeEvent } from 'react';
import type { CreatedSecret, DeviceView } from '@nett/server/contracts.ts';
import { NativeSelect } from '@/components/nett/native-select';
import { AddDevice } from '@/components/settings/add-device';
import type { GuideDevice } from '@/lib/shortcut/devices';

interface DeviceStepProps {
  devices: readonly GuideDevice[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** The selected device's token was created on this page, so later steps can show it. */
  hasToken: boolean;
  onCreated: (created: CreatedSecret<DeviceView>) => void;
}

const LOST_TOKEN =
  'Its token was shown once, when it was added. Lost it? Add this iPhone again below, then revoke the old one in Settings.';

/** Step 1: pick the iPhone being set up, or add it and get its token (shown once). */
export function DeviceStep({ devices, selectedId, onSelect, hasToken, onCreated }: DeviceStepProps) {
  const options = useMemo(() => devices.map((d) => ({ value: d.id, label: d.name })), [devices]);
  const handleChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      onSelect(event.currentTarget.value);
    },
    [onSelect],
  );
  return (
    <>
      <p className="text-muted-foreground">
        Each iPhone gets its own token. It can only send SMS to nett, never read anything.
      </p>
      {devices.length === 0 ? null : (
        <NativeSelect
          id="guide-device"
          name="device"
          label="This iPhone"
          options={options}
          value={selectedId ?? ''}
          onChange={handleChange}
          hint={hasToken ? undefined : LOST_TOKEN}
        />
      )}
      <AddDevice onCreated={onCreated} setupLink={false} />
    </>
  );
}
