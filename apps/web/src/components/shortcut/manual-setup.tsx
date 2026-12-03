'use client';
import { ChevronDown } from 'lucide-react';
import { useCallback, useId, useState } from 'react';
import type { CreatedSecret, DeviceView } from '@nett/server/contracts.ts';
import { Button } from '@/components/ui/button';
import type { GuideDevice } from '@/lib/shortcut/devices';
import { cn } from '@/lib/utils';
import { AutomationSteps } from './automation-steps';
import { DeviceStep } from './device-step';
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
  const [open, setOpen] = useState(false);
  const regionId = useId();
  const toggle = useCallback(() => {
    setOpen((was) => !was);
  }, []);
  return (
    <section className="flex flex-col gap-6 border-t pt-6">
      <Button
        variant="ghost"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={regionId}
        className="-ml-3 self-start text-muted-foreground"
      >
        Set it up manually
        <ChevronDown aria-hidden="true" className={cn('transition-transform', open && 'rotate-180')} />
      </Button>
      <div id={regionId} hidden={!open}>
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
      </div>
    </section>
  );
}
