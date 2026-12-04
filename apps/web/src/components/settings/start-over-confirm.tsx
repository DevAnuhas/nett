'use client';
import { useCallback, useState } from 'react';
import { START_OVER_PHRASE } from '@nett/core/typed-phrase.ts';
import { ConfirmSheet } from '@/components/nett/confirm/confirm-sheet';
import { DatePicker } from '@/components/nett/date-picker';
import { Button } from '@/components/ui/button';
import { startOverConsequence } from '@/lib/settings/track-from';
import { useHydrated } from '@/lib/use-hydrated';

interface StartOverConfirmProps {
  /** The demo cannot start over (and is offered no day). */
  disabled: boolean;
  /** Today in the owner's zone: the latest day the picker offers. */
  today: string;
  /** Where the picker starts: the first of this month, what Start over used before it had a picker. */
  defaultDay: string;
  /** Starts over from the day picked, once "start over" was typed. The sheet stays busy until it settles. */
  onStartOver: (day: string) => Promise<void>;
}

/** The app's words for the day (TrackFromText), shared with Settings' Track from. */
const DAY_LABEL = 'Start counting from';
const DAY_HINT =
  'Statements and SMS from before this day are left out. A new date applies to what arrives from now on.';

/**
 * The first day Nett counts afterwards (the app's "Then" section: any day up to today, the first of
 * this month until changed), Start over's button, and its ConfirmSheet: destructive, naming the
 * day, and its button works only once "start over" (the owner's words) is typed. Other copy
 * proposed: owner to confirm.
 */
export function StartOverConfirm({ disabled, today, defaultDay, onStartOver }: StartOverConfirmProps) {
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(defaultDay);
  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);
  const handleDay = useCallback((iso: string | null) => {
    // The picker is not clearable, so null never comes; keeping the last day is the safe answer.
    if (iso !== null) setDay(iso);
  }, []);
  const handleConfirm = useCallback(async () => onStartOver(day), [day, onStartOver]);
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
      <Button
        variant="destructive"
        className="self-start"
        onClick={handleOpen}
        disabled={disabled || !hydrated}
        aria-busy={!hydrated}
      >
        Start over
      </Button>
      <ConfirmSheet
        open={open}
        onOpenChange={setOpen}
        title="Start over?"
        consequence={startOverConsequence(day, today)}
        confirmLabel="Delete everything and start over"
        tone="destructive"
        typedPhrase={START_OVER_PHRASE}
        onConfirm={handleConfirm}
      />
    </>
  );
}
