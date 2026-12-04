import type { CreatedSecret, DeviceView } from '@nett/server/contracts.ts';
import type { GuideDevice } from '@/lib/shortcut/devices';
import { AutomationSteps } from './automation-steps';
import { DeviceStep } from './device-step';
import { Disclosure } from './disclosure';
import { GuideStep } from './guide-step';

export interface ManualSetupProps {
  banks: readonly string[];
  alertPattern: string;
  cleanupPattern: string;
  codePattern: string;
  ingestUrl: string;
  devices: readonly GuideDevice[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  token: string | null;
  onCreated: (created: CreatedSecret<DeviceView>) => void;
}

/** The fallback: the whole shortcut built by hand, collapsed until asked for. */
export function ManualSetup(props: ManualSetupProps) {
  const { devices, selectedId, onSelect, token, onCreated } = props;
  return (
    <section className="flex flex-col gap-6 border-t pt-6">
      <Disclosure label="Set it up manually">
        <p className="mb-6 max-w-prose text-sm text-muted-foreground">
          If the shortcut will not add, build the same steps yourself. It takes about ten minutes.
        </p>
        <ol className="flex flex-col gap-10">
          <GuideStep n={1} id="manual-device" title="Give this iPhone a token">
            <DeviceStep
              devices={devices}
              selectedId={selectedId}
              onSelect={onSelect}
              hasToken={token !== null}
              onCreated={onCreated}
            />
          </GuideStep>
          <AutomationSteps
            banks={props.banks}
            alertPattern={props.alertPattern}
            cleanupPattern={props.cleanupPattern}
            codePattern={props.codePattern}
            ingestUrl={props.ingestUrl}
            token={token}
          />
        </ol>
      </Disclosure>
    </section>
  );
}
