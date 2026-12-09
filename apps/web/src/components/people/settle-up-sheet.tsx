'use client';
import { useCallback, useMemo, useState, useTransition } from 'react';
import { formatMoney } from '@nett/core/money.ts';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { Button } from '@/components/ui/button';
import type { MoneyPlaceOption } from '@/lib/data/types';
import { ownerTodayAction } from '@/lib/actions/picker';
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
  /**
   * Today in the owner's time zone, by the server's clock when the page loaded. The sheet asks the
   * server again when it opens (a page can stay open past midnight) and keeps this if it can't.
   */
  today: string;
}

/**
 * Record money that moved between you and a person, either way, on a day up to today, with an
 * optional note (the iPhone app's Settle up, D-073). Only places in the settled currency are offered;
 * the button names the outcome ("Record Rs 2,000.00 from Ama"). A toast offers Undo (D-070).
 */
export function SettleUpSheet({ personId, name, standing, accounts, today: pageToday }: SettleUpSheetProps) {
  const { currency } = standing.amount;
  const places = useMemo(() => settlePlaces(accounts, currency), [accounts, currency]);
  const [open, setOpen] = useState(false);
  const [direction, setDirection] = useState<SettleDirection>(standing.settles ?? 'they_paid_me');
  const [minor, setMinor] = useState<number | null>(standing.amount.minor > 0 ? standing.amount.minor : null);
  const [accountId, setAccountId] = useState<string | null>(places[0]?.id ?? null);
  const [today, setToday] = useState<string>(pageToday);
  const [, startTransition] = useTransition();
  // Null: today, the server's (refreshed when the sheet opens).
  const [date, setDate] = useState<string | null>(null);

  // Every opening starts from what is owed now (the page refreshes after a settlement, but this
  // component's state would otherwise keep the last one's amount), on today by the server's clock.
  const handleOpen = useCallback(() => {
    setDirection(standing.settles ?? 'they_paid_me');
    setMinor(standing.amount.minor > 0 ? standing.amount.minor : null);
    setAccountId((current) => (places.some((p) => p.id === current) ? current : (places[0]?.id ?? null)));
    setToday(pageToday);
    setDate(null);
    setOpen(true);
    startTransition(async () => {
      try {
        setToday(await ownerTodayAction());
      } catch {
        // Offline or signed out meanwhile: the page's today stands, and the server re-checks the day.
      }
    });
  }, [pageToday, places, standing.amount.minor, standing.settles]);
  const close = useCallback(() => {
    setOpen(false);
  }, []);
  const { settle, pending, ready } = useSettle(close);
  const day = date ?? today;
  // `date` stays null unless a day was picked: then the server's today decides.
  const choices = useMemo(
    () => ({ personId, direction, minor, currency, accountId, date, note: '' }),
    [accountId, currency, date, direction, minor, personId],
  );
  // The note never blocks recording; it is read from the form when the button is pressed.
  const canRecord = settleInput(choices, today) !== null;
  const handleRecord = useCallback(
    (form: FormData) => {
      const note = form.get('note');
      const input = settleInput({ ...choices, note: typeof note === 'string' ? note : '' }, today);
      if (input !== null) settle(input, name);
    },
    [choices, name, settle, today],
  );

  return (
    <>
      <Button variant="outline" size="sm" wrap onClick={handleOpen} disabled={!ready} aria-busy={!ready}>
        {`Settle up with ${name}`}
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
          <Button type="submit" size="lg" wrap disabled={pending || !canRecord} aria-busy={pending}>
            {recordLabel(direction, minor === null || minor <= 0 ? null : { minor, currency }, name)}
          </Button>
        </form>
      </ResponsiveSheet>
    </>
  );
}
