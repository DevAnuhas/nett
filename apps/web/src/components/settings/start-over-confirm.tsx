'use client';
import { useCallback, useState } from 'react';
import { START_OVER_PHRASE } from '@nett/core/typed-phrase.ts';
import { DatePicker } from '@/components/nett/date-picker';
import { startOverConsequence } from '@/lib/settings/track-from';
import { TypedConfirmButton } from './typed-confirm-button';

interface StartOverConfirmProps {
  /** The demo cannot start over (and is offered no day). */
  disabled: boolean;
  /** Today in the owner's zone: the latest day the picker offers. */
  today: string;
  /** Where the picker starts: the first of this month, what Start over used before it had a picker. */
  defaultDay: string;
  /**
   * Starts over from the day picked, once "start over" was typed, with what was typed (the server
   * checks both again). The sheet stays busy until it settles.
   */
  onStartOver: (typed: string, day: string) => Promise<void>;
}

/**
 * The picker's name: its own, since Settings' Track from (Profile) has a "Start counting from" picker
 * on the same page and a screen reader must tell them apart. The hint is the app's words (TrackFromText).
 */
const DAY_LABEL = 'After starting over, count from';
const DAY_HINT =
  'Statements and SMS from before this day are left out. A new date applies to what arrives from now on.';

/**
 * The first day Nett counts afterwards (the app's "Then" section: any day up to today, the first of
 * this month until changed), then Start over's button and its ConfirmSheet (TypedConfirmButton):
 * destructive, naming the day, and its button works only once "start over" (the owner's words) is
 * typed. Other copy proposed: owner to confirm.
 */
export function StartOverConfirm({ disabled, today, defaultDay, onStartOver }: StartOverConfirmProps) {
  const [day, setDay] = useState(defaultDay);
  const handleDay = useCallback((iso: string | null) => {
    // The picker is not clearable, so null never comes; keeping the last day is the safe answer.
    if (iso !== null) setDay(iso);
  }, []);
  const handleConfirm = useCallback(async (typed: string) => onStartOver(typed, day), [day, onStartOver]);
  return (
    <>
      {disabled ? null : (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">Then</p>
          <DatePicker
            label={DAY_LABEL}
            value={day}
            onValueChange={handleDay}
            today={today}
            max={today}
            hint={DAY_HINT}
          />
        </div>
      )}
      <TypedConfirmButton
        label="Start over"
        title="Start over?"
        consequence={startOverConsequence(day, today)}
        confirmLabel="Delete everything and start over"
        typedPhrase={START_OVER_PHRASE}
        disabled={disabled}
        onConfirm={handleConfirm}
      />
    </>
  );
}
