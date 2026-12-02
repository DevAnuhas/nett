/** Small helpers shared by the SMS planners: dates, amounts, pairing, decline links. */
import { dateInZone, daysBetween } from '../ledger/dates.ts';
import type { DraftMeta } from '../ledger/drafts.ts';
import { convertMinor } from '../money.ts';
import { merchantSimilarity } from '../rules/text.ts';
import type { Minor, Money } from '../types.ts';
import type { ActionableSms, RecentDecline, SmsPlanInput } from './sms-types.ts';
import type { ClearingLine, PendingLine, PlaceInfo } from './types.ts';

/** A decline and its retry (or a purchase and its earlier decline) are linked within 15 minutes. */
export const DECLINE_LINK_MINUTES = 15;
export const DECLINE_MIN_SIMILARITY = 0.6;
export const SMS_PAIR_WINDOW_DAYS = 3;
const MINUTE_MS = 60_000;

export function smsDate(input: SmsPlanInput, occurredAt: string): string {
  return dateInZone(occurredAt, input.timeZone);
}

/**
 * The amount in the place currency: as stated, or converted at the learned/default rate (never
 * rounding a real amount to zero). Null when a conversion is needed and no rate is known.
 */
export function localAmount(
  input: SmsPlanInput,
  place: PlaceInfo,
  amount: Money,
): { minor: Minor; original: Money | null } | null {
  if (amount.currency === place.currency) return { minor: amount.minor, original: null };
  if (input.fxRatePpm === null) return null;
  const converted = convertMinor(amount.minor, input.fxRatePpm, amount.currency, place.currency);
  return { minor: Math.max(converted, 1), original: amount };
}

export function smsMeta(
  input: SmsPlanInput,
  over: { occurredAt: string; description: string; merchant: string | null; confidence: number },
): DraftMeta {
  return {
    state: 'estimated',
    source: 'sms',
    purchaseDate: smsDate(input, over.occurredAt),
    occurredAt: over.occurredAt,
    description: over.description.trim().replaceAll(/\s+/gu, ' ').slice(0, 200) || 'SMS',
    merchant: over.merchant,
    confidence: over.confidence,
  };
}

/** A clearing line from another own place with exactly this amount, dated within ±3 days. */
export function findPair(
  input: SmsPlanInput,
  place: PlaceInfo,
  signedAmount: Minor,
  date: string,
): ClearingLine | null {
  const candidates = input.clearing
    .filter(
      (c) =>
        c.otherPlaceId !== place.id &&
        c.currency === place.currency &&
        c.amount === signedAmount &&
        Math.abs(daysBetween(c.date, date)) <= SMS_PAIR_WINDOW_DAYS,
    )
    .toSorted(
      (a, b) =>
        Math.abs(daysBetween(a.date, date)) - Math.abs(daysBetween(b.date, date)) ||
        (a.lineId < b.lineId ? -1 : 1),
    );
  return candidates[0] ?? null;
}

function minutesApart(a: string, b: string): number {
  return Math.abs(new Date(a).getTime() - new Date(b).getTime()) / MINUTE_MS;
}

/** Same amount, similar merchant, within 15 minutes. */
export function sameAttempt(
  a: { merchant: string | null; amount: Money; occurredAt: string },
  b: { merchant: string | null; amount: Money; occurredAt: string },
): boolean {
  return (
    a.amount.currency === b.amount.currency &&
    a.amount.minor === b.amount.minor &&
    minutesApart(a.occurredAt, b.occurredAt) <= DECLINE_LINK_MINUTES &&
    a.merchant !== null &&
    b.merchant !== null &&
    merchantSimilarity(a.merchant, b.merchant) >= DECLINE_MIN_SIMILARITY
  );
}

/** Declines on another place (or an unnamed card) that this successful purchase retried. */
export function declinesRetriedBy(
  input: SmsPlanInput,
  purchase: { placeId: string; merchant: string | null; amount: Money; occurredAt: string },
): string[] {
  return input.recentDeclines
    .filter((d: RecentDecline) => d.placeId !== purchase.placeId && sameAttempt(d, purchase))
    .map((d) => d.eventId);
}

/** Join window around the SMS date P for manual/receipt estimates: [P-1, P+2]. */
export const JOIN_WINDOW = { from: -1, to: 2 } as const;
export const JOIN_FX_TOLERANCE_PERCENT = 5;
export const JOIN_MIN_SIMILARITY = 0.6;

/** Join before create: a pending manual/receipt estimate with this amount, date and a compatible merchant. */
export function findJoin(
  input: SmsPlanInput,
  sms: Extract<ActionableSms, { type: 'card_purchase' }>,
  amount: { minor: Minor; fx: boolean },
): PendingLine | null {
  const { minor, fx } = amount;
  const date = smsDate(input, sms.occurredAt);
  const candidates = input.joinCandidates
    .map((c) => ({
      c,
      days: daysBetween(date, c.purchaseDate),
      similarity: c.merchant === null ? null : merchantSimilarity(c.merchant, sms.merchant),
    }))
    .filter(
      ({ c, days, similarity }) =>
        c.amount < 0 &&
        (c.amount === -minor ||
          (fx && Math.abs(-c.amount - minor) * 100 <= JOIN_FX_TOLERANCE_PERCENT * minor)) &&
        days >= JOIN_WINDOW.from &&
        days <= JOIN_WINDOW.to &&
        (similarity === null || similarity >= JOIN_MIN_SIMILARITY),
    )
    .toSorted(
      (a, b) =>
        Math.abs(a.days) - Math.abs(b.days) ||
        (b.similarity ?? 0) - (a.similarity ?? 0) ||
        (a.c.createdAt < b.c.createdAt ? -1 : 1),
    );
  return candidates[0]?.c ?? null;
}
