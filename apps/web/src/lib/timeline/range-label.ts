import { formatShortDate } from '@/lib/format/dates';

export interface DateRange {
  from: string | null;
  to: string | null;
}

/** The timeline date filter's words: "Any date", "3 Nov to 9 Nov", "From 3 Nov", "Until 9 Nov". */
export function rangeLabel({ from, to }: DateRange, today: string): string {
  if (from !== null && to !== null) {
    const start = formatShortDate(from, today);
    return from === to ? start : `${start} to ${formatShortDate(to, today)}`;
  }
  if (from !== null) return `From ${formatShortDate(from, today)}`;
  if (to !== null) return `Until ${formatShortDate(to, today)}`;
  return 'Any date';
}
