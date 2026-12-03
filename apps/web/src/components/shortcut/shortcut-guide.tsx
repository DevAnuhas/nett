'use client';
import { useCallback, useMemo, useState } from 'react';
import type { CreatedSecret, DeviceView } from '@nett/server/contracts.ts';
import type { GuideDevice } from '@/lib/shortcut/devices';
import { AddShortcut } from './add-shortcut';
import { CheckStep } from './check-step';
import { GuideStep } from './guide-step';
import { ManualSetup } from './manual-setup';
import { MessageAutomation } from './message-automation';

export interface ShortcutGuideProps {
  devices: readonly GuideDevice[];
  initialDeviceId: string | null;
  /** The device step 1 sets up instead of making a new one (`guideDevices`, D-054). */
  setupDeviceId: string | null;
  timeZone: string;
  /** The shared demo workspace refuses new devices: the steps show without the button. */
  demo: boolean;
  /** For "Set it up manually": the banks covered, both patterns and the ingest URL. */
  banks: readonly string[];
  alertPattern: string;
  cleanupPattern: string;
  codePattern: string;
  ingestUrl: string;
}

const DEMO_LINE = 'Not available in the demo.';

/** "Connect your iPhone": add the shortcut, make the automation, check it. Also onboarding step 2. */
export function ShortcutGuide(props: ShortcutGuideProps) {
  const { initialDeviceId, setupDeviceId, timeZone, demo } = props;
  const [devices, setDevices] = useState(props.devices);
  const [selectedId, setSelectedId] = useState(
    initialDeviceId ?? setupDeviceId ?? props.devices[0]?.id ?? null,
  );
  const [setupId, setSetupId] = useState(setupDeviceId);
  const [created, setCreated] = useState<{ deviceId: string; token: string } | null>(null);
  // A new device, or a new token for one already listed: either way it is this setup's device.
  const handleCreated = useCallback((secret: CreatedSecret<DeviceView>) => {
    const made = { id: secret.item.id, name: secret.item.name, used: false };
    setDevices((list) => [made, ...list.filter((d) => d.id !== made.id)]);
    setSelectedId(made.id);
    setSetupId(made.id);
    setCreated({ deviceId: made.id, token: secret.token });
  }, []);
  const takenNames = useMemo(() => devices.map((d) => d.name), [devices]);
  const device = devices.find((d) => d.id === selectedId) ?? null;
  const setupDevice = devices.find((d) => d.id === setupId) ?? null;
  const token = created !== null && created.deviceId === selectedId ? created.token : null;
  return (
    <div className="flex flex-col gap-10">
      <ol className="flex flex-col gap-10">
        <GuideStep n={1} id="connect-add" title="Add the nett Shortcut">
          {demo ? (
            <p className="text-muted-foreground">{DEMO_LINE}</p>
          ) : (
            <AddShortcut device={setupDevice} takenNames={takenNames} onCreated={handleCreated} />
          )}
        </GuideStep>
        <GuideStep n={2} id="connect-automation" title="Run it on every message">
          <MessageAutomation />
        </GuideStep>
        <GuideStep n={3} id="connect-check" title="Check it works">
          <CheckStep
            devices={devices}
            device={device}
            onSelect={setSelectedId}
            timeZone={timeZone}
            noDevice={demo ? DEMO_LINE : 'Add the nett Shortcut in step 1 first.'}
          />
        </GuideStep>
      </ol>
      {demo ? null : (
        <ManualSetup
          banks={props.banks}
          alertPattern={props.alertPattern}
          cleanupPattern={props.cleanupPattern}
          codePattern={props.codePattern}
          ingestUrl={props.ingestUrl}
          devices={devices}
          selectedId={selectedId}
          onSelect={setSelectedId}
          token={token}
          onCreated={handleCreated}
        />
      )}
    </div>
  );
}
