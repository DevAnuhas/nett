'use client';
import { useCallback, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { updateProfileAction } from '@/lib/actions/settings';
import { formatShortDate } from '@/lib/format/dates';
import { trackFromLine } from '@/lib/settings/track-from';
import { TrackFromPicker } from './track-from-picker';

interface TrackFromFormProps {
  /** The first day nett counts; null: none chosen, everything counts. */
  trackFrom: string | null;
  /** The day the picker starts on when none is chosen (the first of this month). */
  suggested: string;
  today: string;
}

/**
 * "nett starts counting from 1 Nov" (the owner's words), and a date to change it. The rest of the
 * copy and where this sits are proposed: owner to confirm.
 */
export function TrackFromForm({ trackFrom, suggested, today }: TrackFromFormProps) {
  const [date, setDate] = useState(trackFrom ?? suggested);
  const [pending, startTransition] = useTransition();
  const handleSave = useCallback(() => {
    startTransition(async () => {
      const result = await updateProfileAction({ trackFrom: date });
      if (result.ok) toast(`nett starts counting from ${formatShortDate(date, today)}`);
      else toast(result.error.title, { description: result.error.message });
    });
  }, [date, today]);
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <p className="font-medium">{trackFromLine(trackFrom, today)}</p>
      <p className="text-sm text-muted-foreground">
        Statements and SMS from before this day are left out. A new date applies to what arrives from now on.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <TrackFromPicker value={date} today={today} onChange={setDate} />
        <Button
          onClick={handleSave}
          disabled={pending || date === trackFrom}
          aria-busy={pending}
          className="self-start"
        >
          Count from {formatShortDate(date, today)}
        </Button>
      </div>
    </div>
  );
}
