'use client';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';
import { Button } from '@/components/ui/button';
import {
  addMonths,
  calendarMove,
  clampDate,
  dayLabel,
  monthGrid,
  monthOf,
  monthTitle,
  WEEKDAYS_SHORT,
} from '@/lib/format/calendar';
import { cn } from '@/lib/utils';

interface CalendarProps {
  /** The chosen day, if any. */
  value: string | null;
  today: string;
  min?: string | null;
  max?: string | null;
  onSelect: (iso: string) => void;
}

/**
 * A month grid (WAI-ARIA date picker dialog pattern): a [grid] of day buttons with one tab stop.
 * Arrows move by day and week, Home/End to the week's ends, Page Up/Down by month; Enter or a tap
 * chooses. Days outside min/max cannot be chosen. Focus starts on the chosen day, else today.
 */
export function Calendar({ value, today, min = null, max = null, onSelect }: CalendarProps) {
  const titleId = useId();
  const [focused, setFocused] = useState(() => clampDate(value ?? today, min, max));
  const [month, setMonth] = useState(() => monthOf(focused));
  const grid = useRef<HTMLTableElement>(null);
  /** Move focus to the focused day after a key or on open; a click focuses by itself. */
  const pendingFocus = useRef(true);

  useEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    grid.current?.querySelector<HTMLButtonElement>(`[data-iso="${focused}"]`)?.focus();
  }, [focused]);

  const go = useCallback(
    (iso: string) => {
      const next = clampDate(iso, min, max);
      pendingFocus.current = true;
      setFocused(next);
      setMonth(monthOf(next));
    },
    [max, min],
  );
  /** The month buttons carry the focused day along (keeping the grid's one tab stop), not DOM focus. */
  const shiftMonth = useCallback(
    (months: number) => {
      const next = clampDate(addMonths(focused, months), min, max);
      setFocused(next);
      setMonth(monthOf(next));
    },
    [focused, max, min],
  );
  const handlePrevious = useCallback(() => {
    shiftMonth(-1);
  }, [shiftMonth]);
  const handleNext = useCallback(() => {
    shiftMonth(1);
  }, [shiftMonth]);
  const handleKey = useCallback(
    (event: KeyboardEvent<HTMLTableElement>) => {
      const next = calendarMove(focused, event.key);
      if (next === null) return;
      event.preventDefault();
      go(next);
    },
    [focused, go],
  );
  const handleDay = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      const { iso } = event.currentTarget.dataset;
      if (iso !== undefined) onSelect(iso);
    },
    [onSelect],
  );
  const outOfRange = (iso: string): boolean => (min !== null && iso < min) || (max !== null && iso > max);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={handlePrevious}
          aria-label="Previous month"
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <h3 id={titleId} aria-live="polite" className="text-base font-semibold">
          {monthTitle(month)}
        </h3>
        <Button type="button" variant="ghost" size="icon" onClick={handleNext} aria-label="Next month">
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
      <table
        ref={grid}
        // The WAI-ARIA date picker pattern: a table that is a grid of day buttons.
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role -- see above
        role="grid"
        aria-labelledby={titleId}
        onKeyDown={handleKey}
        className="w-full border-collapse"
      >
        <thead>
          <tr>
            {WEEKDAYS_SHORT.map((w) => (
              <th
                key={w.full}
                scope="col"
                abbr={w.full}
                className="pb-1 text-xs font-semibold text-foreground"
              >
                {w.short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthGrid(month).map((week) => (
            <tr key={week[0]?.iso}>
              {week.map((day) => {
                const selected = day.iso === value;
                return (
                  <td key={day.iso} aria-selected={selected} className="p-0.5 text-center">
                    <button
                      type="button"
                      data-iso={day.iso}
                      tabIndex={day.iso === focused ? 0 : -1}
                      aria-label={dayLabel(day.iso)}
                      aria-current={day.iso === today ? 'date' : undefined}
                      disabled={outOfRange(day.iso)}
                      onClick={handleDay}
                      className={cn(
                        'nett-amount inline-grid size-11 place-items-center rounded-full text-base outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-muted disabled:text-subtle disabled:line-through pointer-fine:size-9 pointer-fine:text-sm',
                        !day.inMonth && 'text-subtle',
                        day.iso === today && !selected && 'font-semibold text-positive',
                        selected && 'bg-primary font-semibold text-primary-foreground active:bg-primary',
                      )}
                    >
                      {Number(day.iso.slice(8, 10))}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
