'use client';
import { useCallback, useMemo } from 'react';
import type { ChangeEvent } from 'react';
import { SHORTCUT_TEST_ALERT } from '@nett/core/parsers/shortcut.ts';
import { NativeSelect } from '@/components/nett/native-select';
import { CopyField } from '@/components/settings/copy-field';
import type { GuideDevice } from '@/lib/shortcut/devices';
import { ShortcutTest } from './shortcut-test';

interface CheckStepProps {
  devices: readonly GuideDevice[];
  device: GuideDevice | null;
  onSelect: (id: string) => void;
  timeZone: string;
  /** Shown instead of the check when there is no device yet. */
  noDevice: string;
}

/** Step 3: pick the iPhone (when there are several), watch for its first alert, send a test. */
export function CheckStep({ devices, device, onSelect, timeZone, noDevice }: CheckStepProps) {
  const options = useMemo(() => devices.map((d) => ({ value: d.id, label: d.name })), [devices]);
  const handleSelect = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      onSelect(event.currentTarget.value);
    },
    [onSelect],
  );
  return (
    <>
      {devices.length > 1 ? (
        <NativeSelect
          id="check-device"
          name="device"
          label="This iPhone"
          options={options}
          value={device?.id ?? ''}
          onChange={handleSelect}
        />
      ) : null}
      <ShortcutTest key={device?.id ?? 'none'} device={device} timeZone={timeZone} noDevice={noDevice}>
        <CopyField
          id="sample-alert"
          label="Or text yourself this"
          value={SHORTCUT_TEST_ALERT}
          copyLabel="Copy sample alert"
          hint="A test alert: when it arrives, the shortcut sends it and the check above turns green. nett never records it."
          multiline
        />
      </ShortcutTest>
    </>
  );
}
