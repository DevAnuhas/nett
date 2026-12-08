'use client';
import { useCallback } from 'react';
import { DatePicker } from '@/components/nett/date-picker';
import { SwitchField } from '@/components/nett/switch-field';

interface GoalTargetDateProps {
  on: boolean;
  date: string;
  today: string;
  onToggle: (on: boolean) => void;
  onDate: (iso: string) => void;
}

/** "Target date": when on, the day to reach the goal by (the iPhone app's switch and picker). */
export function GoalTargetDate({ on, date, today, onToggle, onDate }: GoalTargetDateProps) {
  const handleDate = useCallback(
    (iso: string | null) => {
      if (iso !== null) onDate(iso);
    },
    [onDate],
  );
  return (
    <div className="flex flex-col gap-3">
      <SwitchField
        label="Target date"
        hint="Nett says whether your saving rate gets you there in time."
        checked={on}
        onCheckedChange={onToggle}
      />
      {on ? <DatePicker label="Reach it by" value={date} onValueChange={handleDate} today={today} /> : null}
    </div>
  );
}
