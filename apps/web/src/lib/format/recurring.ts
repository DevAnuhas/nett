/**
 * Words for recurring charges, as the iPhone app says them (RecurringSections): the cadence as a
 * word, dates as every other date in Nett ("26 Nov"), never raw ISO dates or enum values. Pure.
 */
import type { ChargeCadence } from '@nett/core/recurring.ts';
import { formatShortDate, isIsoDate } from './dates.ts';

const CADENCE: Record<ChargeCadence, string> = {
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
};

export function cadenceLabel(cadence: ChargeCadence): string {
  return CADENCE[cadence];
}

/** "4 statement charges": the evidence behind a suggestion. */
export function chargeCount(count: number): string {
  return `${count} statement ${count === 1 ? 'charge' : 'charges'}`;
}

/** "26 Sep · 26 Oct · 26 Nov". A date that is not YYYY-MM-DD is shown as it came, never thrown on. */
export function evidenceDates(evidence: readonly { date: string }[], today: string): string {
  return evidence.map(({ date }) => (isIsoDate(date) ? formatShortDate(date, today) : date)).join(' · ');
}

/** "Expected around 26 Dec", or "Waiting for the next charge" when there is no date to give. */
export function expectedLine(nextExpected: string | null, today: string): string {
  return nextExpected !== null && isIsoDate(nextExpected)
    ? `Expected around ${formatShortDate(nextExpected, today)}`
    : 'Waiting for the next charge';
}
