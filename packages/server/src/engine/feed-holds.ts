/** Bank messages held over a possible bank feed duplicate (D-128), as the review queue shows them. */
import { addDays, dateInZone } from '@nett/core/ledger/dates.ts';
import type { Money } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { writeAuditRow } from '../db.ts';
import type { HeldBankMessage } from '../contracts.ts';
import { loadProfile, lockPlace, tryLockPlace } from './places.ts';
import { HELD_REASON, heldMark, joinFits, readFeed, tooManyCandidates } from './feed-duplicates.ts';
import type { AccountMovement, FeedLine } from './feed-duplicates.ts';
import { isUuid, jsonValue, toInstant } from './rows.ts';
import { insertEvidence } from './write.ts';

/** toISOString's shape, as Postgres's to_char writes it in UTC. */
const ISO_UTC = 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"';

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
  // When each was held, as ISO text in UTC: `heldAt` is written with toISOString, and received_at
  // is formatted the same, so text order is time order. Compared as text, never cast: a malformed
  // value cannot break the queue.
  const rows = await ctx.tx<HeldRow[]>`
    with held as (
      select id, parse->>'accountId' as account_id, received_at, parse->'held' as held,
             coalesce(parse->>'heldAt', to_char(received_at at time zone 'UTC', ${ISO_UTC})) as held_at
      from nett.originals
      where kind = 'sms' and status = 'unrouted' and parse->>'error' = ${HELD_REASON}
    )
    select id, account_id, received_at, held from held
    where held_at >= to_char((${since}::date::timestamp at time zone ${profile.timeZone}) at time zone 'UTC', ${ISO_UTC})
    order by held_at desc, received_at desc, id limit ${limit}`;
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
 * The payments among `transactionIds` that have a line on the account, as the held-message checks
 * read them. SMS evidence from any account counts here, stricter than the join's same-account
 * rule: a payment that already carries an SMS of its own is never given a second one.
 */
async function readRecorded(
  ctx: Ctx,
  accountId: string,
  transactionIds: readonly string[],
): Promise<FeedLine[]> {
  return ctx.tx<FeedLine[]>`
    select t.id as transaction_id, l.amount_minor, l.currency,
           case when e.feed_created and t.merchant is null then null else t.description end as description,
           t.merchant, t.purchase_date, l.cleared_on,
           exists (select 1 from nett.evidence ev where ev.transaction_id = t.id and ev.role = 'sms') as sms_seen
    from nett.transactions t join nett.ledger_lines l on l.transaction_id = t.id and l.account_id = ${accountId}
    left join nett.bank_feed_events e on e.transaction_id = t.id
    where t.id = any(${[...transactionIds]}::uuid[]) and t.state <> 'void'
    order by t.id, l.id`;
}

/** The payment among `recorded` a message settles into (`settlesInto`, the join's own candidates read now), or null. */
async function paymentFor(
  ctx: Ctx,
  message: Held,
  recorded: readonly FeedLine[],
  claimed: ReadonlySet<string>,
): Promise<string | null> {
  const facts = heldFacts(message.parse);
  const accountId: unknown = message.parse.accountId;
  if (facts === null || typeof accountId !== 'string') return null;
  const movement = { accountId, date: facts.date, amount: facts.amount, description: facts.merchant };
  const posted = await readFeed(ctx, movement);
  return settlesInto({ posted, recorded, movement, claimed });
}

/** The message becomes the payment's SMS evidence and leaves held, naming the payment it settled into. */
async function settleMessage(ctx: Ctx, message: Held, payment: string): Promise<void> {
  await insertEvidence(ctx, [{ transactionId: payment, role: 'sms', originalId: message.id }]);
  const { error: _error, heldAt: _heldAt, ...parse } = message.parse;
  await ctx.tx`update nett.originals set status = 'parsed',
    parse = ${ctx.tx.json(jsonValue({ ...parse, settledBy: payment }))} where id = ${message.id}`;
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
    where kind = 'sms' and status = 'unrouted' and parse->>'error' = ${HELD_REASON}
      and parse->>'accountId' = ${accountId} and parse->'held' is not null
    order by received_at, id`;
  if (held.length === 0) return [];
  const recorded = await readRecorded(ctx, accountId, transactionIds);
  const claimed = new Set(recorded.filter((row) => row.sms_seen).map((row) => row.transaction_id));
  const settled: string[] = [];
  for (const message of held) {
    // oxlint-disable-next-line no-await-in-loop -- the join's own candidates, read for each message in turn
    const payment = await paymentFor(ctx, message, recorded, claimed);
    if (payment === null) continue;
    claimed.add(payment);
    // oxlint-disable-next-line no-await-in-loop -- each message claims its payment before the next looks
    await settleMessage(ctx, message, payment);
    settled.push(message.id);
  }
  return settled;
}

/**
 * The messages that move to the payment kept in place of the voided one (D-134): those that settle
 * into it by `settlesInto`, the test a new payment must pass, oldest first. A kept payment that
 * already has an SMS (one moved here a moment ago included), or another payment that fits as
 * exactly, keeps the message from moving. Each move is audited (`message.moved`).
 *
 * Locks (D-070): a message moves only under its account's posting lock, which the answer took
 * before its payment's (`lockSettledAccounts`); it is never waited for here, after the payment's
 * lock: when another request holds it, the message is held again instead. Only once one account
 * lock is held is the kept payment locked, as the SMS join locks its posting, and read again under
 * the lock, so a void that won the race leaves nothing to move to; an SMS holding the posting lock
 * and the kept payment is never waited for without the posting lock.
 */
async function moveToKept(
  ctx: Ctx,
  messages: readonly Held[],
  from: { voidedId: string; keptId: string },
): Promise<Set<string>> {
  const moved = new Set<string>();
  if (!isUuid(from.keptId)) return moved;
  let keptLocked = false;
  for (const message of messages) {
    const accountId: unknown = message.parse.accountId;
    // oxlint-disable-next-line no-await-in-loop -- one account's lock at a time, never waited for
    if (typeof accountId !== 'string' || !(await tryLockPlace(ctx, 'import', accountId))) continue;
    if (!keptLocked) {
      // Only now, holding an account lock: an SMS, import or receipt takes its posting lock first too.
      // oxlint-disable-next-line no-await-in-loop -- once, before the first move
      await ctx.tx`select id from nett.transactions where id = ${from.keptId} for no key update`;
      keptLocked = true;
    }
    // Read for each message: one moved before it has made the kept payment's SMS seen.
    // oxlint-disable-next-line no-await-in-loop -- each message sees the moves before it
    const kept = await readRecorded(ctx, accountId, [from.keptId]);
    // oxlint-disable-next-line no-await-in-loop -- see above
    const payment = await paymentFor(ctx, message, kept, new Set());
    if (payment !== from.keptId) continue;
    // oxlint-disable-next-line no-await-in-loop -- see above
    await settleMessage(ctx, message, from.keptId);
    moved.add(message.id);
    // oxlint-disable-next-line no-await-in-loop -- one audit row per message, in the void's transaction
    await writeAuditRow(ctx.tx, ctx.actor, {
      action: 'message.moved',
      outcome: 'ok',
      targetType: 'original',
      targetId: message.id,
      detail: { fromTransactionId: from.voidedId, transactionId: from.keptId },
    });
  }
  return moved;
}

/**
 * A voided or undone payment gives back the held messages that settled into it. Its SMS evidence
 * on the payment is removed, so the voided entry no longer lists it. When the payment was voided
 * as a duplicate of `keptId`, a message that is exactly the kept payment moves there (`moveToKept`,
 * D-134). Every other one returns to held (`unrouted`, `bank_feed_overlap` as of now, its facts
 * and merchant kept, `settledBy` cleared), audited (`message.held_again`), and shows in the review
 * queue again instead of vanishing with the void. Runs under the void's lock on the transaction
 * row, and for a duplicate's answer under the messages' posting locks (`lockSettledAccounts`);
 * repeating it finds nothing left. A message the SMS join matched is not one of these: it was
 * never held. Returns the messages held again.
 */
export async function restoreHeldMessages(
  ctx: Ctx,
  transactionId: string,
  opts: { keptId?: string | null } = {},
): Promise<string[]> {
  const settled = await ctx.tx<Held[]>`
    select id, parse from nett.originals
    where kind = 'sms' and status = 'parsed' and parse->>'settledBy' = ${transactionId}
    order by received_at, id`;
  if (settled.length === 0) return [];
  await ctx.tx`
    delete from nett.evidence
    where transaction_id = ${transactionId} and role = 'sms'
      and original_id = any(${settled.map((message) => message.id)}::uuid[])`;
  const keptId = opts.keptId ?? null;
  const moved =
    keptId === null ? new Set<string>() : await moveToKept(ctx, settled, { voidedId: transactionId, keptId });
  const ids = settled.filter((message) => !moved.has(message.id)).map((message) => message.id);
  if (ids.length === 0) return [];
  await ctx.tx`
    update nett.originals
    set status = 'unrouted', parse = (parse - 'settledBy') || ${ctx.tx.json(heldMark(ctx))}
    where id = any(${ids}::uuid[])`;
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

/**
 * The posting locks of the accounts whose messages settled into this payment, in id order. An
 * answer that may move them to the payment kept instead (a duplicate's) takes these before the
 * payment's own lock, as SMS ingest takes its account's before its candidates (D-070, D-134).
 */
export async function lockSettledAccounts(ctx: Ctx, transactionId: string): Promise<void> {
  const rows = await ctx.tx<{ account_id: string }[]>`
    select distinct parse->>'accountId' as account_id from nett.originals
    where kind = 'sms' and status = 'parsed' and parse->>'settledBy' = ${transactionId}
      and parse->>'accountId' is not null`;
  for (const accountId of rows.map((row) => row.account_id).toSorted((a, b) => a.localeCompare(b))) {
    // oxlint-disable-next-line no-await-in-loop -- shared posting locks are acquired in stable order
    await lockPlace(ctx, 'import', accountId);
  }
}
