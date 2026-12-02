'use client';
import { useCallback, useState } from 'react';
import { formatMoney, formatPlain } from '@nett/core/money.ts';
import { AmountField } from '@/components/nett/amount-field';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useSettle } from '@/lib/people/use-settle';
import type { PlaceOption } from '@/lib/data/types';
import type { Standing } from '@/lib/format/person';
import { PlaceSelect } from './place-select';

interface SettleUpSheetProps {
  personId: string;
  name: string;
  standing: Standing;
  accounts: PlaceOption[];
}

type Direction = 'they_paid_me' | 'i_paid_them';

/** Record money that moved between you and a person, either way. */
export function SettleUpSheet({ personId, name, standing, accounts }: SettleUpSheetProps) {
  const [open, setOpen] = useState(false);
  const [direction, setDirection] = useState<Direction>(standing.settles ?? 'they_paid_me');
  const [minor, setMinor] = useState<number | null>(standing.amount.minor > 0 ? standing.amount.minor : null);
  const cash = accounts.find((a) => a.systemRole === 'cash_wallet');
  const [accountId, setAccountId] = useState<string | null>(cash?.id ?? accounts[0]?.id ?? null);

  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);
  const handleDirection = useCallback((value: string) => {
    if (value === 'they_paid_me' || value === 'i_paid_them') setDirection(value);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
  }, []);
  const { settle, pending } = useSettle(close);
  const handleRecord = useCallback(() => {
    if (minor === null || minor <= 0 || accountId === null) return;
    settle({ personId, name, direction, accountId, amount: { minor, currency: standing.amount.currency } });
  }, [accountId, direction, minor, name, personId, settle, standing.amount.currency]);

  return (
    <>
      <Button variant="outline" size="sm" onClick={handleOpen}>
        Settle up with {name}
      </Button>
      <ResponsiveSheet
        open={open}
        onOpenChange={setOpen}
        title={`Settle up with ${name}`}
        description={`${standing.text}${standing.settles === null ? '' : ` ${formatMoney(standing.amount)}`}.`}
      >
        <form action={handleRecord} className="flex flex-col gap-5">
          <ToggleGroup
            type="single"
            value={direction}
            onValueChange={handleDirection}
            aria-label="Who paid"
            spacing={0}
            className="w-full rounded-md bg-muted p-0.5"
          >
            <ToggleGroupItem value="they_paid_me" className="flex-1">
              {name} paid me
            </ToggleGroupItem>
            <ToggleGroupItem value="i_paid_them" className="flex-1">
              I paid {name}
            </ToggleGroupItem>
          </ToggleGroup>
          <AmountField
            label="Amount"
            currency={standing.amount.currency}
            defaultText={
              standing.amount.minor > 0 ? formatPlain(standing.amount.minor, standing.amount.currency) : ''
            }
            onValueChange={setMinor}
          />
          <PlaceSelect
            id={`settle-${personId}-account`}
            label={direction === 'they_paid_me' ? 'Paid into' : 'Paid from'}
            places={accounts}
            value={accountId}
            onChange={setAccountId}
          />
          <Button
            type="submit"
            size="lg"
            disabled={pending || minor === null || accountId === null}
            aria-busy={pending}
          >
            Record settlement
          </Button>
        </form>
      </ResponsiveSheet>
    </>
  );
}
