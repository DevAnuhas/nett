/**
 * The checks a learned statement must pass before anything is imported (docs/learned-formats.md §4),
 * and how a failure is told: the rule, plain words, and the exact row and difference where there is
 * one. Pure data and formatting.
 */
import { formatPlain } from '../money.ts';
import type { SelfCheckFailure } from '../reconcile/selfcheck.ts';
import type { Currency, Minor } from '../types.ts';

export const FORMAT_CHECKS = [
  'no_rows',
  'unread_row',
  'bad_date',
  'ambiguous_dates',
  'date_order',
  'outside_period',
  'unverifiable',
  'balance_chain',
  'closing',
  'totals',
  'no_movement',
  'currency',
  'orientation',
  'card_direction',
] as const;
export type FormatCheck = (typeof FORMAT_CHECKS)[number];

export interface FormatFailure {
  check: FormatCheck;
  /** Plain words for the person, safe to show. */
  message: string;
  /** The file's row (1-based) the failure is about, when there is one. */
  line?: number;
  /** balance_chain and closing: the self-check failure (row, expected, printed, difference). */
  selfCheck?: SelfCheckFailure;
  /** totals: what the rows add up to and what the file prints. */
  expected?: Minor;
  printed?: Minor;
}

export function failure(
  check: FormatCheck,
  message: string,
  extra: Omit<FormatFailure, 'check' | 'message'> = {},
): FormatFailure {
  return { check, message, ...extra };
}

/** '12,450.00' with a minus when negative: the plain amount, for messages. */
export function plainAmount(minor: Minor, currency: Currency): string {
  const text = formatPlain(Math.abs(minor), currency);
  return minor < 0 ? `-${text}` : text;
}
