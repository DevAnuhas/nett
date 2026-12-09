/** Bank messages held over a possible bank feed duplicate (D-128), as the review queue shows them. */
import { addDays, dateInZone } from '@nett/core/ledger/dates.ts';
import type { Money } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import type { HeldBankMessage } from '../contracts.ts';
import { loadProfile } from './places.ts';
import { toInstant } from './rows.ts';

/** How long a held message stays in the queue: the longest feed capture window. */
export const HELD_MESSAGE_DAYS = 31;
export const HELD_MESSAGE_LIMIT = 20;

export const HELD_BANK_MESSAGE =
  'Nett kept this bank message without adding a payment, because the bank feed may already have it. If it was a different payment, add it by hand.';

interface HeldRow {
  id: string;
  account_id: string | null;
  received_at: Date;
  held: { amount?: Money; date?: string } | null;
}

function isMoney(value: unknown): value is Money {
  return (
    typeof value === 'object' &&
    value !== null &&
    'minor' in value &&
    'currency' in value &&
    Number.isSafeInteger(value.minor) &&
    typeof value.currency === 'string'
  );
}

/** Newest first, received in the last HELD_MESSAGE_DAYS of the owner's days. */
export async function listHeldBankMessages(
  ctx: Ctx,
  limit: number = HELD_MESSAGE_LIMIT,
): Promise<HeldBankMessage[]> {
  const profile = await loadProfile(ctx);
  const since = addDays(dateInZone(ctx.now, profile.timeZone), -HELD_MESSAGE_DAYS);
  const rows = await ctx.tx<HeldRow[]>`
    select id, parse->>'accountId' as account_id, received_at, parse->'held' as held
    from nett.originals
    where kind = 'sms' and status = 'unrouted' and parse->>'error' = 'bank_feed_overlap'
      and received_at >= ${since}::date
    order by received_at desc, id limit ${limit}`;
  return rows.map((row) => ({
    originalId: row.id,
    accountId: row.account_id,
    receivedAt: toInstant(row.received_at),
    amount: isMoney(row.held?.amount) ? row.held.amount : null,
    date: typeof row.held?.date === 'string' ? row.held.date : null,
    reason: 'bank_feed_overlap' as const,
    message: HELD_BANK_MESSAGE,
  }));
}
