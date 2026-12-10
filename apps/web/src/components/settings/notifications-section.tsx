'use client';
import { useCallback } from 'react';
import { SectionHeader } from '@/components/nett/section-header';
import { SwitchField } from '@/components/nett/switch-field';
import type { PushState } from '@/lib/push/keys';
import { usePush } from '@/lib/push/use-push';

const EXPLAIN: Record<PushState | 'checking', string> = {
  checking: 'Checking this device.',
  unsupported: 'This browser cannot receive alerts. The evening digest and the Questions list still work.',
  'needs-install':
    'On iPhone, alerts only reach the installed app: tap Share, then Add to Home Screen, and open Nett from there.',
  'not-configured': 'Alerts are not set up on this server yet.',
  denied: 'Alerts are blocked for Nett in your browser settings. Allow them there, then come back.',
  off: 'Large amounts and anything that does not add up reach you at once. Everything else waits for the evening digest.',
  on: 'This device gets an alert at once for large amounts and anything that does not add up.',
};

/** Instant alerts on this device (web push). */
export function NotificationsSection() {
  const { state, confirmed, error, pending, turnOn, turnOff } = usePush();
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
      <SwitchField
        label="Alerts on this device"
        hint={EXPLAIN[state]}
        error={error}
        checked={state === 'on'}
        onCheckedChange={handleChange}
        disabled={!available || !confirmed || pending}
        className="rounded-lg border bg-card p-4"
      />
    </section>
  );
}
