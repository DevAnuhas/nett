'use client';
import { useCallback } from 'react';
import { SectionHeader } from '@/components/nett/section-header';
import { Switch } from '@/components/ui/switch';
import type { PushState } from '@/lib/push/keys';
import { usePush } from '@/lib/push/use-push';

const EXPLAIN: Record<PushState | 'checking', string> = {
  checking: 'Checking this device.',
  unsupported: 'This browser cannot receive alerts. The evening digest and the Questions list still work.',
  'needs-install':
    'On iPhone, alerts only reach the installed app: tap Share, then Add to Home Screen, and open nett from there.',
  'not-configured': 'Alerts are not set up on this server yet.',
  denied: 'Alerts are blocked for nett in your browser settings. Allow them there, then come back.',
  off: 'Large amounts and anything that does not add up reach you at once. Everything else waits for the evening digest.',
  on: 'This device gets an alert at once for large amounts and anything that does not add up.',
};

/** Instant alerts on this device (web push). */
export function NotificationsSection() {
  const { state, error, pending, turnOn, turnOff } = usePush();
  const available = state === 'on' || state === 'off';
  const handleChange = useCallback(
    (checked: boolean) => {
      if (checked) turnOn();
      else turnOff();
    },
    [turnOff, turnOn],
  );
  return (
    <section
      id="notifications"
      aria-labelledby="notifications-title"
      className="flex scroll-mt-6 flex-col gap-3"
    >
      <SectionHeader id="notifications-title" title="Notifications" />
      <div className="flex items-start justify-between gap-4 rounded-lg border bg-card p-4">
        <div className="flex flex-col gap-1">
          <label htmlFor="push-switch" className="font-medium">
            Alerts on this device
          </label>
          <p className="text-sm text-muted-foreground">{EXPLAIN[state]}</p>
          {error === null ? null : (
            <p role="alert" className="text-sm font-medium text-attention">
              {error}
            </p>
          )}
        </div>
        <Switch
          id="push-switch"
          checked={state === 'on'}
          onCheckedChange={handleChange}
          disabled={!available || pending}
          // A 44 px hit area around the 18 px track (S13), the same way small buttons get theirs.
          className="relative mt-0.5 before:absolute before:-inset-[13px] before:content-['']"
        />
      </div>
    </section>
  );
}
