'use client';
import { Calendar } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { isIsoDate } from '@/lib/format/dates';

interface DateRangeFilterProps {
  from: string | null;
  to: string | null;
  onChange: (changes: { from: string | null; to: string | null }) => void;
}

function label(from: string | null, to: string | null): string {
  if (from === null && to === null) return 'Any date';
  if (from !== null && to !== null) return from === to ? from : `${from} to ${to}`;
  return from === null ? `Until ${to ?? ''}` : `From ${from}`;
}

/** Native date inputs in a popover: the phone's own date picker, no custom calendar. */
export function DateRangeFilter({ from, to, onChange }: DateRangeFilterProps) {
  const [open, setOpen] = useState(false);
  const handleApply = useCallback(
    (data: FormData) => {
      const read = (key: string): string | null => {
        const value = data.get(key);
        return typeof value === 'string' && isIsoDate(value) ? value : null;
      };
      onChange({ from: read('from'), to: read('to') });
      setOpen(false);
    },
    [onChange],
  );
  const handleClear = useCallback(() => {
    onChange({ from: null, to: null });
    setOpen(false);
  }, [onChange]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" className="h-11 shrink-0 font-normal">
          <Calendar aria-hidden="true" />
          {label(from, to)}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72">
        <form action={handleApply} className="flex flex-col gap-3">
          <Field>
            <FieldLabel htmlFor="timeline-from">From</FieldLabel>
            <Input id="timeline-from" name="from" type="date" defaultValue={from ?? ''} />
          </Field>
          <Field>
            <FieldLabel htmlFor="timeline-to">To</FieldLabel>
            <Input id="timeline-to" name="to" type="date" defaultValue={to ?? ''} />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" className="flex-1">
              Show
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
