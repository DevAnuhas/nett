/** Refund originals (ARCHITECTURE.md §5.2 step 8: same place, merchant match, amount <= original, within 60 days). */
import { daysBetween } from '../ledger/dates.ts';
import { merchantSimilarity } from '../rules/text.ts';
import type { Minor, PlaceRef } from '../types.ts';
import type { TxnRef } from './types.ts';

export const REFUND_WINDOW_DAYS = 60;
export const REFUND_MIN_SIMILARITY = 0.6;

export interface Original {
  ref: TxnRef;
  date: string;
  /** Signed amount on the place (negative for a purchase). */
  amount: Minor;
  /** Merchant, else description. */
  name: string;
  /** Non-money lines the refund is posted against (proportionally). */
  counter: { place: PlaceRef; amount: Minor }[];
  /** Refunded so far (positive). Mutated as refunds are planned. */
  refunded: Minor;
}

function refKey(ref: TxnRef): string {
  return ref.kind === 'new' ? `new:${ref.index}` : ref.transactionId;
}

/** Best original for a refund of `amount` (positive): exact amount first, then most recent, then most similar. */
export function findRefundOriginal(
  originals: readonly Original[],
  refund: { amount: Minor; date: string; name: string },
): Original | null {
  const candidates = originals
    .map((o) => ({
      o,
      days: daysBetween(o.date, refund.date),
      similarity: merchantSimilarity(o.name, refund.name),
    }))
    .filter(
      ({ o, days, similarity }) =>
        o.amount < 0 &&
        o.counter.length > 0 &&
        days >= 0 &&
        days <= REFUND_WINDOW_DAYS &&
        refund.amount <= -o.amount - o.refunded &&
        similarity >= REFUND_MIN_SIMILARITY,
    )
    .toSorted(
      (a, b) =>
        Number(-b.o.amount === refund.amount) - Number(-a.o.amount === refund.amount) ||
        a.days - b.days ||
        b.similarity - a.similarity ||
        (refKey(a.o.ref) < refKey(b.o.ref) ? -1 : 1),
    );
  return candidates[0]?.o ?? null;
}
