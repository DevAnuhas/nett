'use client';
import { useCallback } from 'react';
import { formatPlain } from '@nett/core/money.ts';
import type { Money } from '@nett/core/types.ts';
import { AmountField } from '@/components/nett/amount-field';
import { DatePicker } from '@/components/nett/date-picker';
import { Segmented, SegmentedItem } from '@/components/nett/segmented';
import { TextField } from '@/components/nett/text-field';
import type { MoneyPlaceOption } from '@/lib/data/types';
import type { SettleDirection } from '@/lib/people/settle-form';
import { PlaceSelect } from './place-select';

/** What the server keeps of a settlement's note. */
const NOTE_MAX = 500;

interface SettleUpFieldsProps {
  name: string;
  direction: SettleDirection;
  onDirection: (direction: SettleDirection) => void;
  /** What is owed, to start the amount from (in the settled currency). */
  owed: Money;
  onAmount: (minor: number | null) => void;
  places: MoneyPlaceOption[];
  accountId: string | null;
  onAccount: (id: string) => void;
  date: string;
  /** Today in the owner's time zone: the latest day allowed. Null until the sheet has opened. */
  today: string | null;
  onDate: (iso: string) => void;
}

/**
 * Who paid, how much, into or out of which place, on which day, and an optional note. The note is
 * sent with the form (`note`), so the sheet reads it once, when recording.
 */
export function SettleUpFields(props: SettleUpFieldsProps) {
  const { name, direction, onDirection, owed, onAmount, places, accountId, onAccount, date, today, onDate } =
    props;
  const handleDirection = useCallback(
    (value: string) => {
      if (value === 'they_paid_me' || value === 'i_paid_them') onDirection(value);
    },
    [onDirection],
  );
  const handleDate = useCallback(
    (iso: string | null) => {
      // The picker is not clearable, so null never comes; keeping the day shown is the safe answer.
      if (iso !== null) onDate(iso);
    },
    [onDate],
  );
  return (
    <>
      <Segmented label="Who paid" value={direction} onValueChange={handleDirection}>
        <SegmentedItem value="they_paid_me">{name} paid me</SegmentedItem>
        <SegmentedItem value="i_paid_them">I paid {name}</SegmentedItem>
      </Segmented>
      <AmountField
        label="Amount"
        currency={owed.currency}
        defaultText={owed.minor > 0 ? formatPlain(owed.minor, owed.currency) : ''}
        onValueChange={onAmount}
      />
      <PlaceSelect
        label={direction === 'they_paid_me' ? 'Paid into' : 'Paid from'}
        places={places}
        value={accountId}
        onChange={onAccount}
        placeholder="Choose"
      />
      {today === null ? null : (
        <DatePicker label="Date" value={date} onValueChange={handleDate} today={today} max={today} />
      )}
      <TextField id="settle-note" name="note" label="Note (optional)" maxLength={NOTE_MAX} />
    </>
  );
}
