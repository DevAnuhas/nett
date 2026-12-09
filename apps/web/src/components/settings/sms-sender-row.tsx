'use client';
import { useCallback } from 'react';
import type { unbindSmsSenderAction } from '@/lib/actions/sms-senders';
import type { BoundSender } from '@/lib/settings/sms-senders';
import { ConfirmButton } from './confirm-button';

interface SmsSenderRowProps {
  row: BoundSender;
  unbindAction: typeof unbindSmsSenderAction;
  /** The sender is no longer bound: the row leaves the list. */
  onRemoved: (sender: string) => void;
}

/** One bound sender as stored, its account's name (and whether it is archived), and Remove. */
export function SmsSenderRow({ row, unbindAction, onRemoved }: SmsSenderRowProps) {
  const handleConfirm = useCallback(async () => {
    const result = await unbindAction(row.sender);
    if (result.ok) onRemoved(row.sender);
    return result;
  }, [onRemoved, row.sender, unbindAction]);
  return (
    <li className="flex items-center justify-between gap-3 p-4">
      <span className="flex min-w-0 flex-col">
        <span className="font-medium break-words">{row.sender}</span>
        <span className="text-sm text-subtle">
          {row.archived ? `${row.accountName} (archived)` : row.accountName}
        </span>
      </span>
      <ConfirmButton
        label={`Remove sender ${row.sender}`}
        visibleLabel="Remove"
        title="Remove this sender?"
        description={`Nett stops storing messages from ${row.sender}. Payments already added from them stay.`}
        done="Sender removed"
        onConfirm={handleConfirm}
      />
    </li>
  );
}
