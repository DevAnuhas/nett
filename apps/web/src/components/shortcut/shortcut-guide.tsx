'use client';
import { useCallback, useState } from 'react';
import type { CreatedSecret, DeviceView } from '@nett/server/contracts.ts';
import { AutomationSteps } from './automation-steps';
import { DeviceStep } from './device-step';
import type { GuideDevice } from '@/lib/shortcut/devices';
import { GuideStep } from './guide-step';
import { ShortcutTest } from './shortcut-test';

export interface ShortcutGuideProps {
  devices: readonly GuideDevice[];
  initialDeviceId: string | null;
  senders: readonly string[];
  senderPattern: string;
  otpPattern: string;
  ingestUrl: string;
  timeZone: string;
}

/** The iPhone Shortcut setup, start to finish: token, automation, test. Also onboarding step 2. */
export function ShortcutGuide({
  devices: initial,
  initialDeviceId,
  timeZone,
  ...automation
}: ShortcutGuideProps) {
  const [devices, setDevices] = useState(initial);
  const [selectedId, setSelectedId] = useState(initialDeviceId ?? initial[0]?.id ?? null);
  const [created, setCreated] = useState<{ deviceId: string; token: string } | null>(null);
  const handleCreated = useCallback((secret: CreatedSecret<DeviceView>) => {
    setDevices((list) => [{ id: secret.item.id, name: secret.item.name }, ...list]);
    setSelectedId(secret.item.id);
    setCreated({ deviceId: secret.item.id, token: secret.token });
  }, []);
  const device = devices.find((d) => d.id === selectedId) ?? null;
  const token = created !== null && created.deviceId === selectedId ? created.token : null;
  return (
    <ol className="flex flex-col gap-10">
      <GuideStep n={1} id="step-device" title="Give this iPhone a token">
        <DeviceStep
          devices={devices}
          selectedId={selectedId}
          onSelect={setSelectedId}
          hasToken={token !== null}
          onCreated={handleCreated}
        />
      </GuideStep>
      <AutomationSteps
        senders={automation.senders}
        senderPattern={automation.senderPattern}
        otpPattern={automation.otpPattern}
        ingestUrl={automation.ingestUrl}
        token={token}
      />
      <GuideStep n={6} id="step-test" title="Send a test SMS">
        <ShortcutTest key={device?.id ?? 'none'} device={device} timeZone={timeZone} />
      </GuideStep>
    </ol>
  );
}
