'use client';
import { useCallback, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { formatShortDate } from '@/lib/format/dates';
import { cn } from '@/lib/utils';
import { Calendar } from './calendar';
import { ChoicePopup } from './choice/choice-popup';
import { ChoicePopupContent } from './choice/choice-popup-content';
import { ChoiceTrigger } from './choice/choice-trigger';

interface DatePickerProps {
  /** The field's label and the combobox's accessible name. */
  label: string;
  /** Controlled value ('YYYY-MM-DD' or null); leave undefined to let the picker keep its own. */
  value?: string | null;
  defaultValue?: string | null;
  onValueChange?: (iso: string | null) => void;
  /** Submits the date with the surrounding form. */
  name?: string;
  today: string;
  min?: string | null;
  max?: string | null;
  /** Shown before a date is chosen. */
  placeholder?: string;
  /** Offers "Clear" to go back to no date. */
  clearable?: boolean;
  hint?: string;
  variant?: 'field' | 'chip';
}

/**
 * Choose a day (UI run 6: no native date input anywhere). The trigger is [combobox] named by the
 * label and shows the date; it opens the month grid in a bottom sheet on phones and a popover from
 * 768 px. Dates are 'YYYY-MM-DD', never shifted by a time zone.
 */
export function DatePicker({
  label,
  value,
  defaultValue = null,
  onValueChange,
  name,
  today,
  min = null,
  max = null,
  placeholder = 'Choose a date',
  clearable = false,
  hint,
  variant = 'field',
}: DatePickerProps) {
  const labelId = useId();
  const hintId = useId();
  const [open, setOpen] = useState(false);
  const [own, setOwn] = useState<string | null>(defaultValue);
  const current = value === undefined ? own : value;
  const choose = useCallback(
    (iso: string | null) => {
      setOwn(iso);
      setOpen(false);
      onValueChange?.(iso);
    },
    [onValueChange],
  );
  const handleClear = useCallback(() => {
    choose(null);
  }, [choose]);
  const chip = variant === 'chip';

  return (
    <div className={cn('flex flex-col gap-2', chip && 'shrink-0')}>
      <Label id={labelId} className={chip ? 'sr-only' : undefined}>
        {label}
      </Label>
      <ChoicePopup open={open} onOpenChange={setOpen} title={label} fitTrigger={false}>
        <ChoiceTrigger
          labelId={labelId}
          open={open}
          describedBy={hint === undefined ? undefined : hintId}
          variant={variant}
        >
          <span className={cn('nett-amount min-w-0 flex-1', current === null && 'text-subtle')}>
            {current === null ? placeholder : formatShortDate(current, today)}
          </span>
        </ChoiceTrigger>
        <ChoicePopupContent>
          <div className="flex flex-col gap-3 md:w-80">
            <Calendar value={current} today={today} min={min} max={max} onSelect={choose} />
            {clearable && current !== null ? (
              <Button type="button" variant="outline" onClick={handleClear}>
                Clear the date
              </Button>
            ) : null}
          </div>
        </ChoicePopupContent>
      </ChoicePopup>
      {hint === undefined ? null : (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      {name === undefined ? null : <input type="hidden" name={name} value={current ?? ''} />}
    </div>
  );
}
