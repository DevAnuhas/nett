'use client';
import { useCallback, useTransition } from 'react';
import { toast } from 'sonner';
import { formatMoney } from '@nett/core/money.ts';
import type { Money } from '@nett/core/types.ts';
import { settlePersonAction } from '@/lib/actions/people';
import { useHydrated } from '@/lib/use-hydrated';

export interface Settlement {
  personId: string;
  name: string;
  direction: 'they_paid_me' | 'i_paid_them';
  accountId: string;
  amount: Money;
}

/** Records a settlement and says plainly what was recorded. */
export function useSettle(onDone: () => void) {
  const [pending, startTransition] = useTransition();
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
        toast(
          s.direction === 'they_paid_me'
            ? `${s.name} paid you ${formatMoney(s.amount)}`
            : `You paid ${s.name} ${formatMoney(s.amount)}`,
        );
        onDone();
      });
    },
    [onDone],
  );
  // ready: false until hydrated, so the Settle up trigger is disabled while a tap would be lost.
  return { settle, pending, ready: useHydrated() };
}
