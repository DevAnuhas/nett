import Link from 'next/link';
import type { DeviceView } from '@nett/server/contracts.ts';
import { SectionHeader } from '@/components/nett/section-header';
import { sectionActions } from '@/lib/settings/demo';
import { deviceUsage } from '@/lib/settings/device-usage';
import { cn } from '@/lib/utils';
import { AddDevice } from './add-device';
import { DemoNote } from './demo-note';
import { RevokeButton } from './revoke-buttons';

interface DevicesSectionProps {
  devices: DeviceView[];
  today: string;
  timeZone: string;
  /** The shared demo: no adding devices (the server refuses it). */
  demo: boolean;
}

/**
 * Phones that forward bank SMS through the Shortcut. Each has its own write-only token, and says
 * whether a shortcut uses it, so nobody has to guess which token the shortcut has.
 */
export function DevicesSection({ devices, today, timeZone, demo }: DevicesSectionProps) {
  const active = devices.filter((d) => d.revokedAt === null);
  const actions = sectionActions(demo, active.length);
  return (
    <section id="devices" aria-labelledby="devices-title" className="flex scroll-mt-6 flex-col gap-3">
      <SectionHeader id="devices-title" title="Devices">
        <Link
          href="/settings/shortcut"
          className="-my-3 inline-flex min-h-11 items-center text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          Connect your iPhone
        </Link>
      </SectionHeader>
      <p className="-mt-2 text-sm text-muted-foreground">
        Each phone gets a token that can only send bank SMS. It can never read your ledger.
      </p>
      {active.length === 0 ? null : (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {active.map((d) => {
            const usage = deviceUsage(d, today, timeZone);
            return (
              <li key={d.id} className="flex items-center justify-between gap-3 p-4">
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{d.name}</span>
                  <span className={cn('text-sm', usage.used ? 'text-foreground' : 'text-muted-foreground')}>
                    {usage.status}
                  </span>
                  <span className="text-sm text-subtle">{usage.detail}</span>
                </span>
                <RevokeButton kind="device" id={d.id} name={d.name} />
              </li>
            );
          })}
        </ul>
      )}
      {actions.canAdd ? <AddDevice /> : null}
      <DemoNote note={actions.note} />
    </section>
  );
}
