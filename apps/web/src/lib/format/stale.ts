/** One staleness rule for every freshness chip (design review 2): more than 7 days before today. */
import { daysBetween } from './dates.ts';

export const STALE_AFTER_DAYS = 7;

export function isStale(asOf: string, today: string): boolean {
  return daysBetween(asOf, today) > STALE_AFTER_DAYS;
}
