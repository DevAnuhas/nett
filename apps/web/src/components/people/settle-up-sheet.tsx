'use client';
import { useCallback, useMemo, useState } from 'react';
import { formatMoney } from '@nett/core/money.ts';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { Button } from '@/components/ui/button';
import type { MoneyPlaceOption } from '@/lib/data/types';
import { todayInZone } from '@/lib/format/dates';
import type { Standing } from '@/lib/format/person';
import { recordLabel, settleInput, settlePlaces } from '@/lib/people/settle-form';
import type { SettleDirection } from '@/lib/people/settle-form';
import { useSettle } from '@/lib/people/use-settle';
import { SettleUpFields } from './settle-up-fields';

interface SettleUpSheetProps {
  personId: string;
  name: string;
  standing: Standing;
  accounts: MoneyPlaceOption[];
  /** The owner's time zone: "today", the latest day allowed, is worked out in it when the sheet opens. */
  timeZone: string;
}

/**
 * Record money that moved between you and a person, either way, on a day up to today, with an
 * optional note (the iPhone app's Settle up, D-073). Only places in the settled currency are offered;
 * the button names the outcome ("Record Rs 2,000.00 from Ama"). A toast offers Undo (D-070).
 */
export function SettleUpSheet({ personId, name, standing, accounts, timeZone }: SettleUpSheetProps) {
  const { currency } = standing.amount;
  const places = useMemo(() => settlePlaces(accounts, currency), [accounts, currency]);
  const [open, setOpen] = useState(false);
  const [direction, setDirection] = useState<SettleDirection>(standing.settles ?? 'they_paid_me');
  const [minor, setMinor] = useState<number | null>(standing.amount.minor > 0 ? standing.amount.minor : null);
  const [accountId, setAccountId] = useState<string | null>(places[0]?.id ?? null);
  const [today, setToday] = useState<string | null>(null);
  // Null: today, worked out when the sheet opens.
  const [date, setDate] = useState<string | null>(null);

  // Every opening starts from what is owed now (the page refreshes after a settlement, but this
  // component's state would otherwise keep the last one's amount), on today in the owner's zone.
  const handleOpen = useCallback(() => {
    setDirection(standing.settles ?? 'they_paid_me');
    setMinor(standing.amount.minor > 0 ? standing.amount.minor : null);
    setAccountId((current) => (places.some((p) => p.id === current) ? current : (places[0]?.id ?? null)));
    setToday(todayInZone(new Date(), timeZone));
    setDate(null);
    setOpen(true);
  }, [places, standing.amount.minor, standing.settles, timeZone]);
  const close = useCallback(() => {
    setOpen(false);
  }, []);
  const { settle, pending, ready } = useSettle(close);
  const day = date ?? today ?? '';
  const choices = useMemo(
    () => ({ personId, direction, minor, currency, accountId, date: day, note: '' }),
    [accountId, currency, day, direction, minor, personId],
  );
  // The note never blocks recording; it is read from the form when the button is pressed.
  const canRecord = settleInput(choices, today ?? '') !== null;
  const handleRecord = useCallback(
    (form: FormData) => {
      const note = form.get('note');
      const input = settleInput({ ...choices, note: typeof note === 'string' ? note : '' }, today ?? '');
      if (input !== null) settle(input, name);
    },
    [choices, name, settle, today],
  );

  return (
    <>
      <Button variant="outline" size="sm" onClick={handleOpen} disabled={!ready} aria-busy={!ready}>
        Settle up with {name}
      </Button>
      <ResponsiveSheet
        open={open}
        onOpenChange={setOpen}
        title={`Settle up with ${name}`}
        description={`${standing.text}${standing.settles === null ? '' : ` ${formatMoney(standing.amount)}`}.`}
      >
        <form action={handleRecord} className="flex flex-col gap-5">
          <SettleUpFields
            name={name}
            direction={direction}
            onDirection={setDirection}
            owed={standing.amount}
            onAmount={setMinor}
            places={places}
            accountId={accountId}
            onAccount={setAccountId}
            date={day}
            today={today}
            onDate={setDate}
          />
          <Button type="submit" size="lg" disabled={pending || !canRecord} aria-busy={pending}>
            {recordLabel(direction, minor === null || minor <= 0 ? null : { minor, currency }, name)}
          </Button>
        </form>
      </ResponsiveSheet>
    </>
  );
}
