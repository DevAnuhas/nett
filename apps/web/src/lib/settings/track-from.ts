/** Track from: the line that says it. Pure. */
import { formatShortDate } from '@/lib/format/dates';

/**
 * The line above the picker. With a day: the owner's words, "nett starts counting from 1 Nov".
 * Without one (owners from before Track from, the demo) everything counts, and the line says so;
 * that wording is proposed: owner to confirm.
 */
export function trackFromLine(trackFrom: string | null, today: string): string {
  return trackFrom === null
    ? "nett counts everything you've added. Pick a day to start counting from."
    : `nett starts counting from ${formatShortDate(trackFrom, today)}`;
}
