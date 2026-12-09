/** Bank messages held over a possible bank feed duplicate (D-128), as the review queue shows them. */
import { addDays, dateInZone } from '@nett/core/ledger/dates.ts';
import type { Money } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { writeAuditRow } from '../db.ts';
import type { HeldBankMessage } from '../contracts.ts';
import { loadProfile } from './places.ts';
import { HELD_REASON, heldMark, joinFits, readFeed, tooManyCandidates } from './feed-duplicates.ts';
import type { AccountMovement, FeedLine } from './feed-duplicates.ts';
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

/**
 * Most recently held first, held in the last HELD_MESSAGE_DAYS of the owner's days, at most
 * `limit`. A message held before `heldAt` was kept counts from when it arrived, as before.
 */
export async function listHeldBankMessages(
  ctx: Ctx,
  limit: number = HELD_MESSAGE_LIMIT,
): Promise<HeldBankMessage[]> {
  const profile = await loadProfile(ctx);
  const since = addDays(dateInZone(ctx.now, profile.timeZone), -HELD_MESSAGE_DAYS);
  const rows = await ctx.tx<HeldRow[]>`
    select id, parse->>'accountId' as account_id, received_at, parse->'held' as held
    from nett.originals
    where kind = 'sms' and status = 'unrouted' and parse->>'error' = ${HELD_REASON}
      and coalesce((parse->>'heldAt')::timestamptz, received_at)
          >= (${since}::date::timestamp at time zone ${profile.timeZone})
    order by coalesce((parse->>'heldAt')::timestamptz, received_at) desc, id limit ${limit}`;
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
 * The new payment a held message settles into, or null. Exactly one payment must pass the SMS
 * join's exact test (signed amount, day, the message's merchant when it names one) among the join's
 * own candidates (the account's feed postings in the window without SMS evidence) and the new
 * payments, and it must be new. This is the join's exact test and candidate set, not its whole
 * decision, deliberately: the join also holds when another posting merely could be the message,
 * and that posting is usually why the message was held, so the full decision would never let
 * "add it by hand" clear the hold. A read cut off at its limit holds, as the join does.
 */
export function settlesInto(args: {
  posted: readonly FeedLine[];
  recorded: readonly FeedLine[];
  movement: AccountMovement;
  claimed: ReadonlySet<string>;
}): string | null {
  const { posted, recorded, movement, claimed } = args;
  if (tooManyCandidates(posted)) return null;
  const candidates = new Map<string, FeedLine>();
  for (const row of [...posted, ...recorded]) {
    if (!row.sms_seen && !claimed.has(row.transaction_id)) candidates.set(row.transaction_id, row);
  }
  const fits = [...candidates.values()].filter((row) => joinFits(row, movement));
  const [only] = fits;
  const fresh = recorded.some((row) => row.transaction_id === only?.transaction_id);
  return fits.length === 1 && only !== undefined && fresh ? only.transaction_id : null;
}

/**
 * Once a feed posting or link, or a manual add, records payments on the account, a held message
 * that `settlesInto` one of them joins it as its SMS evidence and leaves the review queue. Messages
 * are taken oldest first; a payment one message took is no longer a candidate for the next.
 * Settlements and receipts never settle a message. Runs under the account's posting lock, which
 * SMS ingest takes too.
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
  const claimed = new Set(recorded.filter((row) => row.sms_seen).map((row) => row.transaction_id));
  const settled: string[] = [];
  for (const message of held) {
    const facts = heldFacts(message.parse);
    if (facts === null) continue;
    const movement = { accountId, date: facts.date, amount: facts.amount, description: facts.merchant };
    // oxlint-disable-next-line no-await-in-loop -- the join's own candidates, read for each message in turn
    const posted = await readFeed(ctx, movement);
    const payment = settlesInto({ posted, recorded, movement, claimed });
    if (payment === null) continue;
    claimed.add(payment);
    // oxlint-disable-next-line no-await-in-loop -- each message claims its payment before the next looks
    await insertEvidence(ctx, [{ transactionId: payment, role: 'sms', originalId: message.id }]);
    const { error: _error, heldAt: _heldAt, ...parse } = message.parse;
    // oxlint-disable-next-line no-await-in-loop -- see above
    await ctx.tx`update nett.originals set status = 'parsed',
      parse = ${ctx.tx.json(jsonValue({ ...parse, settledBy: payment }))} where id = ${message.id}`;
    settled.push(message.id);
  }
  return settled;
}

/**
 * A voided or undone payment gives back the held messages that settled into it: each returns to
 * held (`unrouted`, `bank_feed_overlap` as of now, its facts and merchant kept, `settledBy` cleared), its
 * SMS evidence on the payment is removed so the voided entry no longer lists it, and it is audited
 * (`message.held_again`). It shows in the review queue again instead of vanishing with the void.
 * Runs under the void's lock on the transaction row; repeating it finds nothing left to restore. A
 * message the SMS join matched is not one of these: it was never held.
 */
export async function restoreHeldMessages(ctx: Ctx, transactionId: string): Promise<string[]> {
  const rows = await ctx.tx<{ id: string }[]>`
    update nett.originals
    set status = 'unrouted', parse = (parse - 'settledBy') || ${ctx.tx.json(heldMark(ctx))}
    where kind = 'sms' and status = 'parsed' and parse->>'settledBy' = ${transactionId}
    returning id`;
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  await ctx.tx`
    delete from nett.evidence
    where transaction_id = ${transactionId} and role = 'sms' and original_id = any(${ids}::uuid[])`;
  for (const id of ids) {
    // oxlint-disable-next-line no-await-in-loop -- one audit row per message, in the void's transaction
    await writeAuditRow(ctx.tx, ctx.actor, {
      action: 'message.held_again',
      outcome: 'ok',
      targetType: 'original',
      targetId: id,
      detail: { transactionId },
    });
  }
  return ids;
}
