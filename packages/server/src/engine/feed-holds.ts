/** Bank messages held over a possible bank feed duplicate (D-128), as the review queue shows them. */
import { addDays, dateInZone } from '@nett/core/ledger/dates.ts';
import type { Money } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import type { HeldBankMessage } from '../contracts.ts';
import { loadProfile } from './places.ts';
import { joinFits, readFeed } from './feed-duplicates.ts';
import type { FeedLine } from './feed-duplicates.ts';
import { jsonValue, toInstant } from './rows.ts';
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

/**
 * A held message's facts, or null for one held before its merchant was kept (it stays held): a
 * missing merchant is undefined, which is neither null nor a name.
 */
function heldFacts(parse: Record<string, unknown>): HeldFacts | null {
  const facts: unknown = parse.held;
  if (typeof facts !== 'object' || facts === null) return null;
  const amount: unknown = Reflect.get(facts, 'amount');
  const date: unknown = Reflect.get(facts, 'date');
  const merchant: unknown = Reflect.get(facts, 'merchant');
  if (!isMoney(amount) || typeof date !== 'string') return null;
  if (merchant !== null && typeof merchant !== 'string') return null;
  return { amount, date, merchant };
}

/**
 * Once a feed posting or link, or a manual add, records payments on the account, a message held
 * over that account joins one of them as its SMS evidence and leaves the review queue when the SMS
 * join would take it now: exactly one payment passes the join's exact test among the same
 * candidates the join reads (the account's feed postings in the window without SMS evidence) and
 * the new payments, and that one is new. Messages are taken oldest first; a payment one message
 * took is no longer a candidate for the next. Settlements and receipts never settle a message.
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
  // SMS evidence from any account counts here, stricter than the join's same-account rule: a new
  // payment that already carries an SMS of its own is never given a second one.
  const recorded = await ctx.tx<FeedLine[]>`
    select t.id as transaction_id, l.amount_minor, l.currency,
           case when e.feed_created and t.merchant is null then null else t.description end as description,
           t.merchant, t.purchase_date, l.cleared_on,
           exists (select 1 from nett.evidence ev where ev.transaction_id = t.id and ev.role = 'sms') as sms_seen
    from nett.transactions t join nett.ledger_lines l on l.transaction_id = t.id and l.account_id = ${accountId}
    left join nett.bank_feed_events e on e.transaction_id = t.id
    where t.id = any(${[...transactionIds]}::uuid[]) and t.state <> 'void'
    order by t.id, l.id`;
  const fresh = new Set(recorded.map((row) => row.transaction_id));
  const claimed = new Set(recorded.filter((row) => row.sms_seen).map((row) => row.transaction_id));
  const settled: string[] = [];
  for (const message of held) {
    const facts = heldFacts(message.parse);
    if (facts === null) continue;
    const movement = { accountId, date: facts.date, amount: facts.amount, description: facts.merchant };
    // oxlint-disable-next-line no-await-in-loop -- the join's own candidates, read for each message in turn
    const posted = await readFeed(ctx, movement);
    const candidates = new Map<string, FeedLine>();
    for (const row of [...posted, ...recorded]) {
      if (!row.sms_seen && !claimed.has(row.transaction_id)) candidates.set(row.transaction_id, row);
    }
    const fits = [...candidates.values()].filter((row) => joinFits(row, movement));
    const [only] = fits;
    if (fits.length !== 1 || only === undefined || !fresh.has(only.transaction_id)) continue;
    claimed.add(only.transaction_id);
    // oxlint-disable-next-line no-await-in-loop -- each message claims its payment before the next looks
    await insertEvidence(ctx, [{ transactionId: only.transaction_id, role: 'sms', originalId: message.id }]);
    const { error: _error, ...parse } = message.parse;
    // oxlint-disable-next-line no-await-in-loop -- see above
    await ctx.tx`update nett.originals set status = 'parsed',
      parse = ${ctx.tx.json(jsonValue({ ...parse, settledBy: only.transaction_id }))} where id = ${message.id}`;
    settled.push(message.id);
  }
  return settled;
}

/**
 * A voided or undone payment gives back the held messages that settled into it: each returns to
 * held (`unrouted`, `bank_feed_overlap`, its facts and merchant kept, `settledBy` cleared) and is
 * audited, so it shows in the review queue again instead of vanishing with the void. Runs under the
 * void's lock on the transaction row; repeating it finds nothing left to restore. A message the SMS
 * join matched is not one of these: it was never held.
 */
export async function restoreHeldMessages(ctx: Ctx, transactionId: string): Promise<string[]> {
  const rows = await ctx.tx<{ id: string }[]>`
    update nett.originals
    set status = 'unrouted', parse = (parse - 'settledBy') || jsonb_build_object('error', 'bank_feed_overlap')
    where kind = 'sms' and status = 'parsed' and parse->>'settledBy' = ${transactionId}
    returning id`;
  for (const row of rows) {
    // oxlint-disable-next-line no-await-in-loop -- one audit row per message, in the void's transaction
    await ctx.tx`
      insert into nett.audit_log (owner_id, actor_type, actor_id, actor_label, action, target_type, target_id, outcome, detail)
      values (${ctx.userId}, ${ctx.actor.type}, ${ctx.actor.id ?? null}, ${ctx.actor.label ?? null},
              'engine.held_message_restored', 'original', ${row.id}, 'ok', ${ctx.tx.json({ transactionId })})`;
  }
  return rows.map((row) => row.id);
}
