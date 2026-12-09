import Link from 'next/link';
import type { BankSmsCapture } from '@nett/server/contracts-capture.ts';
import { SectionHeader } from '@/components/nett/section-header';
import { Button } from '@/components/ui/button';
import type { Loaded } from '@/lib/data/load';
import type { UnreadSmsView } from '@/lib/settings/learn-sms';
import type { SmsSendersView } from '@/lib/settings/sms-senders';
import { testAlertLink } from '@/lib/shortcut/connect';
import { SmsSenders } from './sms-senders';
import { UnreadBankSms } from './unread-bank-sms';

const status = {
  awaiting_first_capture: 'Waiting for the first bank alert',
  received: 'Bank alert received',
  revoked: 'Disconnected',
} as const;

export function CaptureSection({
  capture,
  timeZone,
  today,
  demo,
  smsSenders,
  unreadSms,
}: {
  capture: BankSmsCapture;
  timeZone: string;
  today: string;
  demo: boolean;
  /** The senders the person bound to an account, for a bank Nett has no plug-in for (D-132). */
  smsSenders: Loaded<SmsSendersView>;
  /** Their messages Nett couldn't read, to learn the wording of while learning is on (D-131). */
  unreadSms: Loaded<UnreadSmsView>;
}) {
  const local = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone });
  const showing = capture.devices.some((device) => device.status !== 'revoked');
  return (
    <section id="capture" aria-labelledby="capture-title" className="flex scroll-mt-6 flex-col gap-4">
      <SectionHeader id="capture-title" title="Nett Capture" focusable />
      <h3 className="text-sm font-semibold">Bank SMS</h3>
      {demo ? (
        <p className="text-sm text-muted-foreground">Bank SMS capture is off in the public demo.</p>
      ) : (
        <>
          {capture.devices.length === 0 ? (
            <p className="text-sm text-muted-foreground">Connect a phone to forward bank alerts.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {capture.devices.map((device) => (
                <li key={device.id} className="flex flex-col gap-2 rounded-lg border bg-card p-4">
                  <div>
                    <p className="font-medium">{device.name}</p>
                    <p className="text-sm text-muted-foreground">{status[device.status]}</p>
                  </div>
                  <dl className="grid gap-1 text-sm">
                    <div className="flex flex-wrap justify-between gap-2">
                      <dt>Last bank alert</dt>
                      <dd>
                        {device.lastCaptureAt === null ? '—' : local.format(new Date(device.lastCaptureAt))}
                      </dd>
                    </div>
                    <div className="flex flex-wrap justify-between gap-2">
                      <dt>Last connection test</dt>
                      <dd>{device.lastTestAt === null ? '—' : local.format(new Date(device.lastTestAt))}</dd>
                    </div>
                    {device.unrecognisedCount === 0 ? null : (
                      <div className="flex flex-wrap justify-between gap-2">
                        <dt>Bank alerts Nett couldn’t read</dt>
                        <dd>{device.unrecognisedCount}</dd>
                      </div>
                    )}
                    {device.securityDroppedCount === 0 ? null : (
                      <div className="flex flex-wrap justify-between gap-2">
                        <dt>Security messages Nett didn’t keep</dt>
                        <dd>{device.securityDroppedCount}</dd>
                      </div>
                    )}
                  </dl>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <Link href="/settings/shortcut">{showing ? 'Shortcut setup' : 'Connect a phone'}</Link>
            </Button>
            {showing ? (
              <Button variant="outline" asChild>
                <a href={testAlertLink()}>Send a test from iPhone</a>
              </Button>
            ) : null}
          </div>
          <SmsSenders loaded={smsSenders} demo={demo} />
          <UnreadBankSms loaded={unreadSms} demo={demo} today={today} timeZone={timeZone} />
        </>
      )}
    </section>
  );
}
