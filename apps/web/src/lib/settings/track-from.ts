/** Track from: the line that says it. Pure. */
import { formatShortDate } from '@/lib/format/dates';

/**
 * The line above the picker. With a day: the owner's words, "Nett starts counting from 1 Nov".
 * Without one (owners from before Track from, the demo) everything counts, and the line says so;
 * that wording is proposed: owner to confirm.
 */
export function trackFromLine(trackFrom: string | null, today: string): string {
  return trackFrom === null
    ? "Nett counts everything you've added. Pick a day to start counting from."
    : `Nett starts counting from ${formatShortDate(trackFrom, today)}`;
}

/**
 * Start over's consequence, with the first day picked (the app's words, StartOverModel): what goes,
 * and the day Nett counts from afterwards.
 */
export function startOverConsequence(trackFrom: string, today: string): string {
  return `Everything listed under Deletes goes, for good. Then Nett counts from ${formatShortDate(trackFrom, today)} and you set it up again.`;
}
