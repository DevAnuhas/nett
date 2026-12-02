'use client';
import { useCallback, useTransition } from 'react';
import { toast } from 'sonner';
import { formatMoney } from '@nett/core/money.ts';
import { addTransactionAction, attachReceiptAction } from '@/lib/actions/entries';

export interface FastAddEntry {
  minor: number;
  description: string;
  accountId: string | null;
  categoryId: string | null;
  photo: File | null;
}

/** Adds the payment, then the receipt photo if there is one; tells the person what happened. */
export function useFastAddSubmit(onDone: () => void) {
  const [pending, startTransition] = useTransition();
  const submit = useCallback(
    (entry: FastAddEntry) => {
      const amount = { minor: entry.minor, currency: 'LKR' };
      const description = entry.description === '' ? 'Payment' : entry.description;
      startTransition(async () => {
        const added = await addTransactionAction({
          amount,
          direction: 'out',
          description,
          accountId: entry.accountId ?? undefined,
          categoryId: entry.categoryId ?? undefined,
        });
        if (!added.ok) {
          toast(added.error.title, { description: added.error.message });
          return;
        }
        if (entry.photo !== null) {
          const data = new FormData();
          data.set('photo', entry.photo);
          data.set('transactionId', added.data.id);
          const attached = await attachReceiptAction(data);
          if (!attached.ok) toast(attached.error.title, { description: attached.error.message });
        }
        toast(`Added ${formatMoney(amount)}, ${description}`);
        onDone();
      });
    },
    [onDone],
  );
  return { submit, pending };
}
