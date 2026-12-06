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

/** "Connect your iPhone": add the shortcut, turn it on, check it. Also onboarding step 2. */
export function ShortcutGuide(props: ShortcutGuideProps) {
  const { initialDeviceId, timeZone, demo } = props;
  const [devices, setDevices] = useState(props.devices);
  const [selectedId, setSelectedId] = useState(initialDeviceId ?? props.devices[0]?.id ?? null);
  const [created, setCreated] = useState<{ deviceId: string; token: string } | null>(null);
  const handleCreated = useCallback((secret: CreatedSecret<DeviceView>) => {
    setDevices((list) => [{ id: secret.item.id, name: secret.item.name }, ...list]);
    setSelectedId(secret.item.id);
    setCreated({ deviceId: secret.item.id, token: secret.token });
  }, []);
  const takenNames = useMemo(() => devices.map((d) => d.name), [devices]);
  const device = devices.find((d) => d.id === selectedId) ?? null;
  const token = created !== null && created.deviceId === selectedId ? created.token : null;
  const ingestHost = new URL(props.ingestUrl).host;
  return (
    <div className="flex flex-col gap-10">
      <ol className="flex flex-col gap-10">
        <GuideStep n={1} id="connect-add" title="Add the nett Shortcut">
          {demo ? (
            <p className="text-muted-foreground">{DEMO_LINE}</p>
          ) : (
            <AddShortcut takenNames={takenNames} onCreated={handleCreated} />
          )}
        </GuideStep>
        <GuideStep n={2} id="connect-automation" title="Turn it on">
          <MessageAutomation />
        </GuideStep>
        <GuideStep n={3} id="connect-check" title="Check it works">
          <CheckStep
            devices={devices}
            device={device}
            onSelect={setSelectedId}
            timeZone={timeZone}
            noDevice={demo ? DEMO_LINE : 'Add the nett Shortcut in step 1 first.'}
            ingestHost={ingestHost}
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
