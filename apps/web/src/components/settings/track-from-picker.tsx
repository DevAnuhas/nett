'use client';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useState } from 'react';
import type { MouseEvent } from 'react';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { Button } from '@/components/ui/button';
import { formatShortDate } from '@/lib/format/dates';
import { monthDays, monthLabel, shiftMonth } from '@/lib/settings/track-from';
import { cn } from '@/lib/utils';

interface TrackFromPickerProps {
  value: string;
  today: string;
  onChange: (date: string) => void;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/**
 * Picks the first day nett counts: a button that opens a sheet with a month of days (no native
 * date input, by the owner's rule). Days after today cannot be picked. To be replaced by the shared
 * DatePicker when the UI primitives land.
 */
export function TrackFromPicker({ value, today, onChange }: TrackFromPickerProps) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(value.slice(0, 7));
  const handleOpen = useCallback(() => {
    setMonth(value.slice(0, 7));
    setOpen(true);
  }, [value]);
  const handlePrevious = useCallback(() => {
    setMonth((m) => shiftMonth(m, -1));
  }, []);
  const handleNext = useCallback(() => {
    setMonth((m) => shiftMonth(m, 1));
  }, []);
  const handlePick = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      const { date } = event.currentTarget.dataset;
      if (date === undefined) return;
      onChange(date);
      setOpen(false);
    },
    [onChange],
  );
  const canGoNext = shiftMonth(month, 1) <= today.slice(0, 7);
  return (
    <>
      <Button
        variant="outline"
        className="self-start"
        onClick={handleOpen}
        aria-label={`Start counting from, ${formatShortDate(value, today)}. Change the date`}
      >
        {formatShortDate(value, today)}
      </Button>
      <ResponsiveSheet open={open} onOpenChange={setOpen} title="Start counting from">
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <Button variant="ghost" size="icon" onClick={handlePrevious} aria-label="Previous month">
              <ChevronLeft aria-hidden="true" />
            </Button>
            <p className="font-medium" aria-live="polite">
              {monthLabel(month)}
            </p>
            <Button
              variant="ghost"
              size="icon"
              onClick={handleNext}
              disabled={!canGoNext}
              aria-label="Next month"
            >
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
          <div
            className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground"
            aria-hidden="true"
          >
            {WEEKDAYS.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          <fieldset className="grid grid-cols-7 gap-1">
            <legend className="sr-only">{monthLabel(month)}</legend>
            {monthDays(month).map((date, i) =>
              date === null ? (
                <span key={`blank-${String(i)}`} />
              ) : (
                <Button
                  key={date}
                  variant={date === value ? 'default' : 'ghost'}
                  size="sm"
                  data-date={date}
                  onClick={handlePick}
                  disabled={date > today}
                  aria-pressed={date === value}
                  aria-label={formatShortDate(date, today)}
                  className={cn('px-0', date === today && date !== value && 'underline underline-offset-4')}
                >
                  {Number(date.slice(8))}
                </Button>
              ),
            )}
          </fieldset>
        </div>
      </ResponsiveSheet>
    </>
  );
}
