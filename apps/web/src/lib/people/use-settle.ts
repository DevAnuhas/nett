'use client';
import { useCallback, useTransition } from 'react';
import { toast } from 'sonner';
import { formatMoney } from '@nett/core/money.ts';
import type { Money } from '@nett/core/types.ts';
import { settlePersonAction } from '@/lib/actions/people';
import { useUndoEntry } from '@/lib/entries/use-undo-entry';
import { useHydrated } from '@/lib/use-hydrated';

export interface Settlement {
  personId: string;
  name: string;
  direction: 'they_paid_me' | 'i_paid_them';
  accountId: string;
  amount: Money;
}

/** Records a settlement, says plainly what was recorded, and offers Undo (D-070). */
export function useSettle(onDone: () => void) {
  const [pending, startTransition] = useTransition();
  const offerUndo = useUndoEntry();
  const settle = useCallback(
    (s: Settlement) => {
      startTransition(async () => {
        const result = await settlePersonAction({
          personId: s.personId,
          amount: s.amount,
          direction: s.direction,
          accountId: s.accountId,
        });
        if (!result.ok) {
          toast(result.error.title, { description: result.error.message });
          return;
        }
        offerUndo(
          s.direction === 'they_paid_me'
            ? `${s.name} paid you ${formatMoney(s.amount)}`
            : `You paid ${s.name} ${formatMoney(s.amount)}`,
          result.data.undo,
        );
        onDone();
      });
    },
    [offerUndo, onDone],
  );
  // ready: false until hydrated, so the Settle up trigger is disabled while a tap would be lost.
  return { settle, pending, ready: useHydrated() };
}
