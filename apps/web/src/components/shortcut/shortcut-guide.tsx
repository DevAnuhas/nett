'use client';
import type { GuideDevice } from '@/lib/shortcut/devices';
import { useGuideDevices } from '@/lib/shortcut/use-guide-devices';
import { AddShortcut } from './add-shortcut';
import { CheckStep } from './check-step';
import { GuideStep } from './guide-step';
import { ManualSetup } from './manual-setup';
import { MessageAutomation } from './message-automation';

export interface ShortcutGuideProps {
  devices: readonly GuideDevice[];
  initialDeviceId: string | null;
  /** The device step 1 sets up instead of making a new one (`guideDevices`, D-056). */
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

/** "Connect your iPhone": add the shortcut, turn it on, check it. Also onboarding step 2. */
export function ShortcutGuide(props: ShortcutGuideProps) {
  const { timeZone, demo } = props;
  const { devices, selectedId, select, device, setupDevice, token, takenNames, handleCreated } =
    useGuideDevices(props);
  const ingestHost = new URL(props.ingestUrl).host;
  return (
    <div className="flex flex-col gap-10">
      <ol className="flex flex-col gap-10">
        <GuideStep n={1} id="connect-add" title="Add the Nett Shortcut">
          {demo ? (
            <p className="text-muted-foreground">{DEMO_LINE}</p>
          ) : (
            <AddShortcut device={setupDevice} takenNames={takenNames} onCreated={handleCreated} />
          )}
        </GuideStep>
        <GuideStep n={2} id="connect-automation" title="Turn it on">
          <MessageAutomation />
        </GuideStep>
        <GuideStep n={3} id="connect-check" title="Check it works">
          <CheckStep
            devices={devices}
            device={device}
            onSelect={select}
            timeZone={timeZone}
            noDevice={demo ? DEMO_LINE : 'Add the Nett Shortcut in step 1 first.'}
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
          onSelect={select}
          token={token}
          onCreated={handleCreated}
        />
      )}
    </div>
  );
}
