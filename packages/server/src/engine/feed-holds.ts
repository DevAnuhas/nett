/** Bank messages held over a possible bank feed duplicate (D-128), as the review queue shows them. */
import { addDays, dateInZone } from '@nett/core/ledger/dates.ts';
import type { Money } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import type { HeldBankMessage } from '../contracts.ts';
import { loadProfile } from './places.ts';
import { sameName } from './feed-duplicates.ts';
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
  /** Null for a feed posting that came without a description: it has no name to match. */
  description: string | null;
  sms_seen: boolean;
}

interface Held {
  id: string;
  parse: Record<string, unknown>;
}

interface HeldFacts {
  amount: Money;
  date: string;
  /** The SMS's merchant; null for a message that names none (a credit, a transfer). */
  merchant: string | null;
}

/** A held message's facts, or null for one held before its merchant was kept (it stays held). */
function heldFacts(parse: Record<string, unknown>): HeldFacts | null {
  const facts: unknown = parse.held;
  if (typeof facts !== 'object' || facts === null || !Object.hasOwn(facts, 'merchant')) return null;
  const amount: unknown = Reflect.get(facts, 'amount');
  const date: unknown = Reflect.get(facts, 'date');
  const merchant: unknown = Reflect.get(facts, 'merchant');
  if (!isMoney(amount) || typeof date !== 'string') return null;
  if (merchant !== null && typeof merchant !== 'string') return null;
  return { amount, date, merchant };
}

/** The SMS join's own test: the same signed amount, currency and day, and its merchant if it names one. */
function fits(facts: HeldFacts, payment: Recorded): boolean {
  return (
    toMinor(payment.amount_minor) === facts.amount.minor &&
    payment.currency === facts.amount.currency &&
    payment.purchase_date === facts.date &&
    (facts.merchant === null || sameName(facts.merchant, payment.description))
  );
}

/**
 * Once a feed posting or link, or a manual add, records a payment on the account, a message held
 * over that account that the payment passes the SMS join's test for joins it as its SMS evidence
 * and leaves the review queue. Messages are taken oldest first among those that fit; each takes
 * the one new payment it fits, never one that already has SMS evidence, and a message two new
 * payments could each be stays held. Settlements and receipts never settle a message. Runs under
 * the account's posting lock, which SMS ingest takes too.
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
           case when e.feed_created and t.merchant is null then null else t.description end as description,
           exists (select 1 from nett.evidence ev where ev.transaction_id = t.id and ev.role = 'sms') as sms_seen
    from nett.transactions t join nett.ledger_lines l on l.transaction_id = t.id and l.account_id = ${accountId}
    left join nett.bank_feed_events e on e.transaction_id = t.id
    where t.id = any(${[...transactionIds]}::uuid[]) and t.state <> 'void'
    order by t.id, l.id`;
  const open = new Map(recorded.filter((r) => !r.sms_seen).map((r) => [r.id, r]));
  const settled: string[] = [];
  for (const message of held) {
    const facts = heldFacts(message.parse);
    const same = facts === null ? [] : [...open.values()].filter((payment) => fits(facts, payment));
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
