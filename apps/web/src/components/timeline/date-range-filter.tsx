'use client';
import { Calendar } from 'lucide-react';
import { useCallback, useState } from 'react';
import type { SubmitEvent } from 'react';
import { DatePicker } from '@/components/nett/date-picker';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { rangeLabel } from '@/lib/timeline/range-label';
import type { DateRange } from '@/lib/timeline/range-label';

interface DateRangeFilterProps extends DateRange {
  today: string;
  onChange: (changes: DateRange) => void;
}

/**
 * From and To in a popover, each Nett's own date picker (UI run 6: no native date input). From
 * cannot pass To and the other way round. Nothing changes until Show; "Any date" clears both.
 */
export function DateRangeFilter({ from, to, today, onChange }: DateRangeFilterProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange>({ from, to });
  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (next) setDraft({ from, to });
      setOpen(next);
    },
    [from, to],
  );
  const handleFrom = useCallback((iso: string | null) => {
    setDraft((d) => ({ ...d, from: iso }));
  }, []);
  const handleTo = useCallback((iso: string | null) => {
    setDraft((d) => ({ ...d, to: iso }));
  }, []);
  const handleApply = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      onChange(draft);
      setOpen(false);
    },
    [draft, onChange],
  );
  const handleClear = useCallback(() => {
    onChange({ from: null, to: null });
    setOpen(false);
  }, [onChange]);
  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="outline" className="h-11 shrink-0 font-normal">
          <Calendar aria-hidden="true" />
          {rangeLabel({ from, to }, today)}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-3">
        <form onSubmit={handleApply} className="flex flex-col gap-3">
          <DatePicker
            label="From"
            value={draft.from}
            onValueChange={handleFrom}
            today={today}
            max={draft.to}
            clearable
          />
          <DatePicker
            label="To"
            value={draft.to}
            onValueChange={handleTo}
            today={today}
            min={draft.from}
            clearable
          />
          <div className="flex gap-2">
            <Button type="submit" className="flex-1">
              Show these dates
            </Button>
            <Button type="button" variant="ghost" onClick={handleClear}>
              Any date
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
