/** Bank messages held over a possible bank feed duplicate (D-128), as the review queue shows them. */
import { addDays, dateInZone } from '@nett/core/ledger/dates.ts';
import type { Money } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import type { HeldBankMessage } from '../contracts.ts';
import { loadProfile } from './places.ts';
import { jsonValue, toInstant, toMinor } from './rows.ts';
import { insertEvidence } from './write.ts';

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

/** Newest first, received in the last HELD_MESSAGE_DAYS of the owner's days, at most `limit`. */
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
      and received_at >= (${since}::date::timestamp at time zone ${profile.timeZone})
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

interface Recorded {
  id: string;
  amount_minor: unknown;
  currency: string;
  purchase_date: string;
  sms_seen: boolean;
}

interface Held {
  id: string;
  parse: Record<string, unknown>;
}

/**
 * Once a payment is recorded on the account (a feed posting or link, a manual add), a message held
 * over that account whose movement it is exactly (same signed amount, currency and day) joins it
 * as its SMS evidence and leaves the review queue. One payment takes one message, oldest first,
 * and only a payment without SMS evidence yet. A message two new payments could each be stays.
 * Runs under the account's posting lock, which SMS ingest takes too.
 */
export async function settleHeldMessages(
  ctx: Ctx,
  accountId: string,
  transactionIds: readonly string[],
): Promise<string[]> {
  if (transactionIds.length === 0) return [];
  const held = await ctx.tx<Held[]>`
    select id, parse from nett.originals
    where kind = 'sms' and status = 'unrouted' and parse->>'error' = 'bank_feed_overlap'
      and parse->>'accountId' = ${accountId} and parse->'held' is not null
    order by received_at, id`;
  if (held.length === 0) return [];
  const recorded = await ctx.tx<Recorded[]>`
    select t.id, l.amount_minor, l.currency, t.purchase_date,
           exists (select 1 from nett.evidence ev where ev.transaction_id = t.id and ev.role = 'sms') as sms_seen
    from nett.transactions t join nett.ledger_lines l on l.transaction_id = t.id and l.account_id = ${accountId}
    where t.id = any(${[...transactionIds]}::uuid[]) and t.state <> 'void'`;
  const open = new Set(recorded.filter((r) => !r.sms_seen).map((r) => r.id));
  const settled: string[] = [];
  for (const message of held) {
    const facts = message.parse.held;
    const amount: unknown = typeof facts === 'object' && facts !== null ? Reflect.get(facts, 'amount') : null;
    const date: unknown = typeof facts === 'object' && facts !== null ? Reflect.get(facts, 'date') : null;
    if (!isMoney(amount) || typeof date !== 'string') continue;
    const same = recorded.filter(
      (r) =>
        open.has(r.id) &&
        toMinor(r.amount_minor) === amount.minor &&
        r.currency === amount.currency &&
        r.purchase_date === date,
    );
    const [only] = same;
    if (same.length !== 1 || only === undefined) continue;
    open.delete(only.id);
    // oxlint-disable-next-line no-await-in-loop -- each message claims its payment before the next looks
    await insertEvidence(ctx, [{ transactionId: only.id, role: 'sms', originalId: message.id }]);
    const { error: _error, ...parse } = message.parse;
    // oxlint-disable-next-line no-await-in-loop -- see above
    await ctx.tx`update nett.originals set status = 'parsed',
      parse = ${ctx.tx.json(jsonValue({ ...parse, settledBy: only.id }))} where id = ${message.id}`;
    settled.push(message.id);
  }
  return settled;
}
