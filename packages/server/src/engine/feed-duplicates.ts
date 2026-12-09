/** Bank-feed overlap at the account's normal posting lock, shared by later SMS and manual entry. */
import { addDays, formatShortDate } from '@nett/core/ledger/dates.ts';
import { formatMoney } from '@nett/core/money.ts';
import { normalizeMerchant } from '@nett/core/parsers/index.ts';
import { estimateMode, possibleSimilarity } from '@nett/core/reconcile/matching.ts';
import type { Minor, Money, TxnDraft } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { NettError } from '../errors.ts';
import { lockPlace, STATEMENT_KINDS } from './places.ts';
import type { Places } from './places.ts';
import { toMinor } from './rows.ts';

const WINDOW_DAYS = 7;
const MAX_CANDIDATES = 1200;

/** A payment on the account as the SMS join reads it. */
export interface FeedLine {
  transaction_id: string;
  amount_minor: unknown;
  currency: string;
  /** Null for a feed posting that came without a description: its stored label is not a name. */
  description: string | null;
  merchant?: string | null;
  purchase_date: string;
  cleared_on: string | null;
  sms_seen: boolean;
}

export interface AccountMovement {
  accountId: string;
  date: string;
  amount: Money;
  description: string | null;
}

export type FeedMatch =
  | { kind: 'none' }
  | { kind: 'hold'; candidates: string[] }
  | { kind: 'join'; transactionId: string };

/**
 * The SMS join's name test: both named, and the same merchant once normalized. A posting without a
 * name (a feed row that came without a description) never passes it.
 */
export function sameName(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return false;
  const name = normalizeMerchant(a);
  return name.length > 0 && name === normalizeMerchant(b);
}

function matchesDescription(row: FeedLine, description: string | null): boolean {
  return sameName(description, row.description);
}

function sameDay(row: FeedLine, date: string): boolean {
  return row.purchase_date === date || row.cleared_on === date;
}

/**
 * Whether a feed posting could be this movement. Same sign first: a refund is never the purchase.
 * A movement in another currency cannot be compared by amount before conversion, so any
 * same-sign posting in the window could be it. Otherwise the statement matcher's own scoring
 * (`estimateMode`), with the feed as the bank side; an unknown description cannot rule it out.
 */
function couldBe(row: FeedLine, movement: AccountMovement): boolean {
  const bank = toMinor(row.amount_minor);
  if (Math.sign(bank) !== Math.sign(movement.amount.minor)) return false;
  if (movement.amount.currency !== row.currency) return true;
  const similarity = possibleSimilarity([movement.description], [row.merchant, row.description]);
  const estimate = { amount: movement.amount.minor, currency: movement.amount.currency, fx: false };
  return estimateMode(bank, estimate, row.currency, similarity) !== null;
}

/**
 * A bank can book one payment as two same-day rows (a principal and a folded fee) that the SMS or
 * person records as one. Two same-day, same-sign postings whose exact sum is the movement could be
 * it. No feed identity is involved.
 */
function foldedInto(rows: readonly FeedLine[], movement: AccountMovement): string[] {
  const target: Minor = movement.amount.minor;
  const same = rows.filter(
    (row) =>
      row.currency === movement.amount.currency && Math.sign(toMinor(row.amount_minor)) === Math.sign(target),
  );
  const ids = new Set<string>();
  for (const [i, a] of same.entries()) {
    for (const b of same.slice(i + 1)) {
      if (
        a.transaction_id !== b.transaction_id &&
        a.purchase_date === b.purchase_date &&
        toMinor(a.amount_minor) + toMinor(b.amount_minor) === target
      ) {
        ids.add(a.transaction_id);
        ids.add(b.transaction_id);
      }
    }
  }
  return [...ids].toSorted();
}

/**
 * The SMS join's exact test for one payment: the same currency, signed amount and day (purchase or
 * clearing), and the movement's merchant when it names one.
 */
export function joinFits(line: FeedLine, movement: AccountMovement): boolean {
  const { amount, date, description } = movement;
  return (
    line.currency === amount.currency &&
    toMinor(line.amount_minor) === amount.minor &&
    sameDay(line, date) &&
    (description === null || matchesDescription(line, description))
  );
}

/** Every feed posting on the account in the window, without locks: only the chosen one is locked. */
export async function readFeed(ctx: Ctx, movement: AccountMovement): Promise<FeedLine[]> {
  const { accountId, date } = movement;
  const from = addDays(date, -WINDOW_DAYS);
  const until = addDays(date, WINDOW_DAYS);
  return ctx.tx<FeedLine[]>`
    select t.id as transaction_id, l.amount_minor, l.currency,
           case when e.feed_created and t.merchant is null then null else t.description end as description,
           t.merchant,
           t.purchase_date, l.cleared_on, exists (
             select 1 from nett.evidence ev left join nett.originals o on o.id = ev.original_id
             where ev.transaction_id = t.id and ev.role = 'sms'
               and coalesce(o.parse->>'accountId', ${accountId}) = ${accountId}
           ) as sms_seen
    from nett.bank_feed_sources s
    join nett.bank_feed_events e on e.source_id = s.id and e.owner_id = s.owner_id
    join nett.transactions t on t.id = e.transaction_id
    join nett.ledger_lines l on l.transaction_id = t.id and l.account_id = s.account_id
    where s.account_id = ${accountId} and t.state <> 'void'
      and (t.purchase_date between ${from} and ${until} or l.cleared_on between ${from} and ${until})
    order by t.id, l.id limit ${MAX_CANDIDATES + 1}`;
}

/** The reason a held message carries in its parse (`error`), as the queue reads it. */
export const HELD_REASON = 'bank_feed_overlap';

/**
 * What marks a message held in its parse: the reason, and when it was held. The queue counts its
 * days from then, so a message held again long after it arrived (its payment voided, a first
 * statement replacing what it settled into) still shows for HELD_MESSAGE_DAYS.
 */
export function heldMark(ctx: Pick<Ctx, 'now'>): { error: typeof HELD_REASON; heldAt: string } {
  return { error: HELD_REASON, heldAt: ctx.now.toISOString() };
}

/** The read was cut off: there may be candidates beyond it, so nothing can be told apart. */
export function tooManyCandidates(rows: readonly FeedLine[]): boolean {
  return rows.length > MAX_CANDIDATES;
}

function decide(rows: readonly FeedLine[], movement: AccountMovement, source: 'sms' | 'manual'): FeedMatch {
  if (tooManyCandidates(rows)) return { kind: 'hold', candidates: [] };
  const candidates = rows.filter((row) => couldBe(row, movement));
  const ids = [
    ...new Set([...candidates.map((row) => row.transaction_id), ...foldedInto(rows, movement)]),
  ].toSorted();
  const [line] = candidates;
  if (ids.length === 0 || line === undefined) {
    return ids.length === 0 ? { kind: 'none' } : { kind: 'hold', candidates: ids };
  }
  if (ids.length !== 1 || (source === 'sms' && line.sms_seen) || !joinFits(line, movement)) {
    return { kind: 'hold', candidates: ids };
  }
  return { kind: 'join', transactionId: line.transaction_id };
}

/**
 * One source can claim each canonical posting at most once. Ambiguous candidates remain open.
 * Called under the account's posting lock, which every feed, SMS, manual and statement posting
 * takes first (D-070). Rows are read without a lock. An SMS join then locks only its chosen
 * posting (`for no key update`, waiting like the statement import does) and decides again on what
 * is committed after the wait, so an Undo or edit that held it is seen. A manual add never joins
 * (any match refuses it), so it takes no row lock at all.
 */
export async function matchFeedEvidence(
  ctx: Ctx,
  movement: AccountMovement,
  source: 'sms' | 'manual',
): Promise<FeedMatch> {
  const first = decide(await readFeed(ctx, movement), movement, source);
  if (first.kind !== 'join' || source === 'manual') return first;
  await ctx.tx`select id from nett.transactions where id = ${first.transactionId} for no key update`;
  const after = decide(await readFeed(ctx, movement), movement, source);
  if (after.kind === 'join' && after.transactionId !== first.transactionId) {
    return { kind: 'hold', candidates: [first.transactionId, after.transactionId].toSorted() };
  }
  return after;
}

export interface BankLeg {
  accountId: string;
  amount: Money;
}

/** How a refusal names what it found: the existing payment(s), in people's words. */
export type DuplicateWords = (found: string) => string;

/**
 * A manual add's refusal (`detail.refusal: 'bank_feed_duplicate'`). The same words reach every
 * client, so they say what happened and suggest nothing a client may not offer: each client adds
 * its own way past (the web's Add anyway, MCP's confirmNotDuplicate).
 */
export const BANK_FEED_DUPLICATE: DuplicateWords = (found) =>
  `This may already be in the bank feed: ${found}. Nothing was added.`;

interface ExistingRow {
  amount_minor: unknown;
  currency: string;
  purchase_date: string;
  description: string | null;
}

/**
 * 'Rs 1,201.00 out on 3 Dec, Sample kiosk', and how many more there are: the earliest payment, on
 * the account where it was found, so "out" or "in" is that account's side.
 */
async function describeExisting(ctx: Ctx, found: ReadonlyMap<string, string>): Promise<string> {
  const ids = [...found.keys()];
  const [row] = await ctx.tx<ExistingRow[]>`
    select l.amount_minor, l.currency, t.purchase_date,
           case when e.feed_created and t.merchant is null then null else t.description end as description
    from unnest(${ids}::uuid[], ${ids.map((id) => found.get(id) ?? '')}::uuid[]) as f (transaction_id, account_id)
    join nett.transactions t on t.id = f.transaction_id
    join nett.ledger_lines l on l.transaction_id = t.id and l.account_id = f.account_id
    left join nett.bank_feed_events e on e.transaction_id = t.id
    order by t.purchase_date, t.id, l.id limit 1`;
  if (row === undefined) return 'an existing payment';
  const minor = toMinor(row.amount_minor);
  const money = formatMoney({ minor: Math.abs(minor), currency: row.currency });
  const name = row.description === null ? '' : `, ${row.description}`;
  const more = found.size > 1 ? ` (and ${found.size - 1} more)` : '';
  return `${money} ${minor < 0 ? 'out' : 'in'} on ${formatShortDate(row.purchase_date)}${name}${more}`;
}

function matchedIds(overlap: FeedMatch): string[] {
  if (overlap.kind === 'hold') return overlap.candidates;
  return overlap.kind === 'join' ? [overlap.transactionId] : [];
}

/**
 * Locks every bank account a posting moves money on, in id order, before any read (D-070), then
 * refuses a likely bank feed duplicate (`conflict`, `detail.refusal: 'bank_feed_duplicate'`, the
 * existing postings in `detail.transactionIds`, and the first of them named in the message).
 * `confirmNotDuplicate` skips only the refusal: the locks are still taken, so the write stays
 * serialized with feed apply, SMS and imports.
 */
export async function guardBankLegs(
  ctx: Ctx,
  entry: { date: string; description: string | null; legs: readonly BankLeg[] },
  opts: { confirmNotDuplicate?: boolean; words?: DuplicateWords } = {},
): Promise<void> {
  const legs = entry.legs.toSorted((a, b) => a.accountId.localeCompare(b.accountId));
  const accountIds = [...new Set(legs.map((leg) => leg.accountId))];
  for (const accountId of accountIds) {
    // oxlint-disable-next-line no-await-in-loop -- shared posting locks are acquired in stable order
    await lockPlace(ctx, 'import', accountId);
  }
  if (opts.confirmNotDuplicate === true) return;
  // Each existing payment, by the account it was found on.
  const found = new Map<string, string>();
  for (const leg of legs) {
    // oxlint-disable-next-line no-await-in-loop -- each read runs under the locks taken above
    const overlap = await matchFeedEvidence(
      ctx,
      { accountId: leg.accountId, date: entry.date, description: entry.description, amount: leg.amount },
      'manual',
    );
    for (const id of matchedIds(overlap)) if (!found.has(id)) found.set(id, leg.accountId);
  }
  if (found.size === 0) return;
  const words = opts.words ?? BANK_FEED_DUPLICATE;
  throw new NettError('conflict', words(await describeExisting(ctx, found)), {
    refusal: 'bank_feed_duplicate',
    transactionIds: [...found.keys()].toSorted(),
  });
}

/**
 * A new entry's bank and card legs through `guardBankLegs`. Explicit manual adds keep their input.
 * The accounts it guarded (and locked), in id order.
 */
export async function guardBankEntry(
  ctx: Ctx,
  places: Places,
  draft: TxnDraft,
  opts: { confirmNotDuplicate?: boolean } = {},
): Promise<string[]> {
  const legs = draft.lines.flatMap((line) => {
    const accountId = places.resolve(line.place);
    return STATEMENT_KINDS.has(places.get(accountId).kind)
      ? [{ accountId, amount: { minor: line.amount, currency: line.currency } }]
      : [];
  });
  await guardBankLegs(ctx, { date: draft.purchaseDate, description: draft.description, legs }, opts);
  return [...new Set(legs.map((leg) => leg.accountId))].toSorted();
}
