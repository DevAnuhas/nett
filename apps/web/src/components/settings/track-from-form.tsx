'use client';
import { useCallback, useState, useTransition } from 'react';
import { DatePicker } from '@/components/nett/date-picker';
import { Button } from '@/components/ui/button';
import { updateProfileAction } from '@/lib/actions/settings';
import { problemToast, showToast } from '@/lib/feedback/toasts';
import { formatShortDate } from '@/lib/format/dates';
import { trackFromLine } from '@/lib/settings/track-from';

interface TrackFromFormProps {
  /** The first day Nett counts; null: none chosen, everything counts. */
  trackFrom: string | null;
  /** The day the picker starts on when none is chosen (the first of this month). */
  suggested: string;
  /**
   * The day the line names when it differs from the saved one. Onboarding passes the day its Continue
   * will save, so the line never says "everything counts" when moving on is about to cut earlier rows.
   */
  countingFrom?: string;
  today: string;
}

/**
 * "Nett starts counting from 1 Nov" (the owner's words), and the shared DatePicker to change it:
 * any day up to today. The rest of the copy and where this sits are proposed: owner to confirm.
 */
export function TrackFromForm({ trackFrom, suggested, today, countingFrom }: TrackFromFormProps) {
  const [date, setDate] = useState(trackFrom ?? suggested);
  const [pending, startTransition] = useTransition();
  const handleDate = useCallback((iso: string | null) => {
    // The picker is not clearable, so null never comes; keeping the last day is the safe answer.
    if (iso !== null) setDate(iso);
  }, []);
  const handleSave = useCallback(() => {
    startTransition(async () => {
      const result = await updateProfileAction({ trackFrom: date });
      if (result.ok) showToast(`Nett starts counting from ${formatShortDate(date, today)}`);
      else problemToast(result.error);
    });
  }, [date, today]);
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <p className="font-medium">{trackFromLine(countingFrom ?? trackFrom, today)}</p>
      <p className="text-sm text-muted-foreground">
        Statements and SMS from before this day are left out. A new date applies to what arrives from now on.
      </p>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <DatePicker
          label="Start counting from"
          value={date}
          onValueChange={handleDate}
          today={today}
          max={today}
        />
        <Button
          onClick={handleSave}
          disabled={pending || date === trackFrom}
          aria-busy={pending}
          className="self-start sm:self-auto"
        >
          Count from {formatShortDate(date, today)}
        </Button>
      </div>
    </div>
  );
}
