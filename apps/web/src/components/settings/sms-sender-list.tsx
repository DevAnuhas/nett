'use client';
import { useCallback, useState } from 'react';
import type { bindSmsSenderAction, unbindSmsSenderAction } from '@/lib/actions/sms-senders';
import { withSender, withoutSender } from '@/lib/settings/sms-senders';
import type { BoundSender, SmsSendersView } from '@/lib/settings/sms-senders';
import { AddSmsSender } from './add-sms-sender';
import { SmsSenderRow } from './sms-sender-row';

const EXPLANATION =
  'For a bank Nett can’t read yet, add the name or number its messages come from, and the account they’re for. Nett stores messages only from banks it knows and senders you add.';
const NO_ACCOUNT = 'To add a sender, first add the bank account or card its messages are for.';

interface SmsSenderListProps {
  view: SmsSendersView;
  bindAction: typeof bindSmsSenderAction;
  unbindAction: typeof unbindSmsSenderAction;
}

/**
 * The bound senders, each as stored (`normalizeSender`) with its account's name and Remove, and the
 * form to add one for a live bank account or card; with none, what to add first.
 */
export function SmsSenderList({ view, bindAction, unbindAction }: SmsSenderListProps) {
  // The list changes here at once with each answer; the refreshed page's list replaces it.
  const [rows, setRows] = useState(view.senders);
  const [given, setGiven] = useState(view.senders);
  if (given !== view.senders) {
    setGiven(view.senders);
    setRows(view.senders);
  }
  const handleAdded = useCallback((row: BoundSender) => {
    setRows((now) => withSender(now, row));
  }, []);
  const handleRemoved = useCallback((sender: string) => {
    setRows((now) => withoutSender(now, sender));
  }, []);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{EXPLANATION}</p>
      {rows.length === 0 ? null : (
        <ul aria-label="Bank senders" className="flex flex-col divide-y rounded-lg border bg-card">
          {rows.map((row) => (
            <SmsSenderRow key={row.sender} row={row} unbindAction={unbindAction} onRemoved={handleRemoved} />
          ))}
        </ul>
      )}
      {view.accounts.length === 0 ? (
        <p className="text-sm text-muted-foreground">{NO_ACCOUNT}</p>
      ) : (
        <AddSmsSender accounts={view.accounts} bindAction={bindAction} onAdded={handleAdded} />
      )}
    </div>
  );
}
