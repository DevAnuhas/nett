/** Owner: engine builder. SMS -> inbox original -> estimated transaction / event / question. ARCHITECTURE.md §5.1 */
import { isSmsAlertType } from '@nett/core/parsers/shortcut.ts';
import { sha256Hex, smsFingerprintSource } from '@nett/core/reconcile/index.ts';
import { UNKNOWN_SENDER, normalizeSender } from '@nett/core/sender.ts';
import type { BankParser, ParsedSms } from '@nett/core/types.ts';
import type { Ctx } from './db.ts';
import { maybeOne } from './db.ts';
import type { IngestSmsInput, IngestSmsResult } from './contracts.ts';
import { NettError } from './errors.ts';
import { advisoryLock, beforeStart, loadPlaces, loadProfile } from './engine/places.ts';
import { parserBySender, registeredParsers } from './engine/parsers.ts';
import type { Places, Profile } from './engine/places.ts';
import {
  hasStatementPlace,
  isCodeForEverySender,
  parseWith,
  processSms,
  readSms,
  senderDrop,
  keepUnclaimed,
  matchesSignature,
  senderReader,
  storedSmsText,
  unclaimedText,
  unreadByPlugin,
} from './engine/sms.ts';
import type { LearnedReading, StoredSms } from './engine/sms.ts';

const MAX_TEXT = 1000;
const MAX_SENDER = 32;
/** A delivery id is one UUID (36 characters); the endpoint refuses anything longer than this first. */
export const MAX_DELIVERY_ID_CHARS = 64;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

/**
 * A phone's delivery id (D-133): one UUID string, in either case. The nil UUID is not one: a client
 * sending it for every message would have all but the first taken for retries.
 */
export function isDeliveryId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_DELIVERY_ID_CHARS &&
    UUID.test(value) &&
    value !== NIL_UUID
  );
}

function validate(input: IngestSmsInput): void {
  if (input.text.length === 0 || input.text.length > MAX_TEXT) {
    throw new NettError('invalid_input', 'text must be 1-1000 characters');
  }
  if (input.sender.length > MAX_SENDER) {
    throw new NettError('invalid_input', 'sender must be at most 32 characters');
  }
  if (Number.isNaN(new Date(input.receivedAt).getTime())) {
    throw new NettError('invalid_input', 'receivedAt is not an instant');
  }
  if (input.deliveryId !== undefined && !isDeliveryId(input.deliveryId)) {
    throw new NettError('invalid_input', 'deliveryId must be a UUID');
  }
}

/**
 * A retry of the same text (a Shortcut retry shifts received_at) within this window of the first
 * receipt is the same message: bank texts print their own minute- or second-level time, so two
 * identical texts this close together are one SMS. A repeated purchase prints a different time.
 * Only for a message that came without a delivery id (D-133).
 */
export const SMS_DUPLICATE_WINDOW_MINUTES = 15;

/**
 * A message with a delivery id is a retry of one with the same id, sender and text received within
 * this window (D-133).
 */
export const SMS_DELIVERY_WINDOW_DAYS = 31;

/** The lock serializing ingests of one (sender, text) for one owner; tests watch pg_locks for it. */
export function smsTextLockKey(ownerId: string, sender: string, text: string): string {
  return `nett.sms:${ownerId}:${normalizeSender(sender)}:${text}`;
}

/**
 * What this owner's messages with the same delivery id received within ±31 days say: `retry` when
 * one has this sender's exact text (the phone sending it again), `reused` when only others do (the
 * client gave the id to another message: a bug of its, never a reason to drop this one).
 */
async function sameDelivery(
  ctx: Ctx,
  input: IngestSmsInput & { deliveryId: string },
): Promise<{ retry: boolean; reused: boolean }> {
  const days = `${SMS_DELIVERY_WINDOW_DAYS} days`;
  const [row] = await ctx.tx<{ retry: boolean | null; seen: boolean }[]>`
    select bool_or(upper(sender) = ${normalizeSender(input.sender)} and body = ${input.text}) as retry,
           count(*) > 0 as seen
    from nett.originals
    where kind = 'sms' and delivery_id = ${input.deliveryId}::uuid
      and received_at between ${input.receivedAt}::timestamptz - ${days}::interval
                          and ${input.receivedAt}::timestamptz + ${days}::interval`;
  const retry = row?.retry === true;
  return { retry, reused: row?.seen === true && !retry };
}

/**
 * Whether this owner already has this sender's exact text received within ±15 minutes; with
 * `withoutDeliveryOnly`, only among messages that came without a delivery id.
 */
async function sameTextNearby(
  ctx: Ctx,
  input: IngestSmsInput,
  opts: { withoutDeliveryOnly: boolean; stampedAt: string | null },
): Promise<boolean> {
  const minutes = `${SMS_DUPLICATE_WINDOW_MINUTES} minutes`;
  const rows = await ctx.tx<{ id: string }[]>`
    select id from nett.originals
    where kind = 'sms' and upper(sender) = ${normalizeSender(input.sender)} and body = ${input.text}
      and received_at between ${input.receivedAt}::timestamptz - ${minutes}::interval
                          and ${input.receivedAt}::timestamptz + ${minutes}::interval
      and (not ${opts.withoutDeliveryOnly}::boolean or delivery_id is null)
      and (${opts.stampedAt}::text is null or parse->>'stampedAt' = ${opts.stampedAt}::text)
    limit 1`;
  return rows.length > 0;
}

/** A message the owner already has, or a new one (with whether its delivery id was seen on another). */
type Seen = { duplicate: true } | { duplicate: false; deliveryIdReused: boolean };

/**
 * Whether the owner already has this message (D-133), so this one is a duplicate:
 *   - with a delivery id: one with the same id, sender and text received within ±31 days (the
 *     phone retrying it), or the same text within ±15 minutes stored without an id (the Shortcut
 *     and the app capturing one alert). Another id with the same text is another message: two
 *     identical purchases. The same id with another text is another message too, flagged as a
 *     reused id: a client bug must never cost an alert.
 *   - without one: the same text within ±15 minutes, with or without an id, as before ids.
 * Takes the (sender, text) lock first, so a retry racing the original, which has its text, waits
 * for it and then sees it.
 */
async function seenBefore(ctx: Ctx, input: IngestSmsInput, stampedAt: string | null): Promise<Seen> {
  await advisoryLock(ctx, smsTextLockKey(ctx.userId, input.sender, input.text));
  const { deliveryId } = input;
  if (deliveryId === undefined) {
    return (await sameTextNearby(ctx, input, { withoutDeliveryOnly: false, stampedAt }))
      ? { duplicate: true }
      : { duplicate: false, deliveryIdReused: false };
  }
  const delivery = await sameDelivery(ctx, { ...input, deliveryId });
  if (delivery.retry || (await sameTextNearby(ctx, input, { withoutDeliveryOnly: true, stampedAt }))) {
    return { duplicate: true };
  }
  return { duplicate: false, deliveryIdReused: delivery.reused };
}

/** The bank plug-in that reads a text, the parse, and the sender id it is stored under. */
interface Route {
  parser: BankParser;
  parsed: ParsedSms;
  /** The learned wording that read it, if one did (D-132): processing holds an unsure reading. */
  learned: LearnedReading | null;
  sender: string;
}

/** Only digits and phone punctuation (+ ( ) . - and spaces), with at least one digit. */
const NUMBER_SHAPED = /^[+\d\s().-]*\d[+\d\s().-]*$/u;

/**
 * A sender that is a phone number or a short code, of any length. A stranger's message arrives
 * under their number, so a number never vouches for a text (D-048): only an empty sender or a
 * contact's name has its text routed by content. Bank sender ids are matched before this.
 */
export function isNumberShapedSender(sender: string): boolean {
  return NUMBER_SHAPED.test(sender.trim());
}

/**
 * A text two or more of the person's banks claim: by their openings, or, when none opens it, by
 * alert signatures it starts with. No bank is guessed (D-139, D-140).
 */
interface Unclaimed {
  unclaimed: true;
}
const UNCLAIMED: Unclaimed = { unclaimed: true };

/**
 * Which of the user's banks a text belongs to (§5.1 step 3; D-030 as amended by D-048), or null
 * to drop it unstored:
 *   - its sender is the sender id of a bank the user has: that bank;
 *   - its sender is another bank's id: dropped (a bank the user does not have);
 *   - its sender is a number (a stranger, a short code): dropped;
 *   - no sender, or a contact's name (as some Message automations pass): the one bank the user
 *     has whose parser reads the text as an alert, stored under that bank's sender id. More than
 *     one, and it is dropped: a guess is never stored. None: the banks whose alert the text opens
 *     like (`readSmsOpening`, D-139) claim it first; only when none does, the banks one of whose
 *     alert signatures it starts with (past ComBank's greeting; a decline or a cancel has no
 *     opening, D-140). One claim: held, asked or counted, masked, under that bank's id; two or
 *     more: unclaimed, stored masked and unread under no sender; none: dropped.
 */
function routeByContent(input: IngestSmsInput, places: Places, timeZone: string): Route | Unclaimed | null {
  const { sender } = input;
  if (parserBySender(sender) !== null || isNumberShapedSender(sender)) return null;
  const read = registeredParsers()
    .filter((parser) => hasStatementPlace(places, parser.bankCode))
    .flatMap((parser): Route[] => {
      const [bankSender] = parser.smsSenders;
      if (bankSender === undefined) return [];
      const sms: StoredSms = { id: '', text: input.text, sender: bankSender, receivedAt: input.receivedAt };
      return [{ parser, parsed: parseWith(parser, sms, timeZone), learned: null, sender: bankSender }];
    });
  const readers = read.filter((r) => isSmsAlertType(r.parsed.type));
  if (readers.length > 0) return readers.length === 1 ? (readers[0] ?? null) : null;
  // No bank reads it whole: the one whose alert it opens like holds it (D-139). Only when none
  // does, the one whose alert signature it starts with (a decline or a cancel moves no money, so
  // has no opening) counts or asks it under its id (D-140). Two of either, and none is guessed.
  const opened = read.filter((r) => {
    const sms = { text: input.text, sender: r.sender, receivedAt: input.receivedAt, timeZone };
    return (r.parser.readSmsOpening?.(sms) ?? null) !== null;
  });
  const claimed = opened.length > 0 ? opened : read.filter((r) => matchesSignature(r.parser, input.text));
  if (claimed.length === 0) return null;
  return claimed.length === 1 ? (claimed[0] ?? null) : UNCLAIMED;
}

/**
 * Which of the user's banks a text belongs to, read: by its sender (the bank's plug-in, or a sender
 * the person bound to an account, D-131, each falling back to the learned wordings), else by content.
 */
async function routeSms(
  ctx: Ctx,
  input: IngestSmsInput,
  loaded: { places: Places; profile: Profile },
): Promise<Route | Unclaimed | null> {
  const { sender } = input;
  const bySender = await senderReader(ctx, sender, loaded.places);
  if (bySender === null) return routeByContent(input, loaded.places, loaded.profile.timeZone);
  const sms = { id: '', text: input.text, sender, receivedAt: input.receivedAt };
  const { parsed, learned } = await readSms(ctx, bySender, { sms, profile: loaded.profile });
  return { parser: bySender, parsed, learned, sender };
}

/**
 * Idempotent by fingerprint, and by the delivery id or the same text nearby (`seenBefore`, a
 * retry). OTPs are dropped before anything is stored, and so are security messages from a sender
 * the person bound (D-132). A text a plug-in could not read is stored with every digit masked but
 * its opening's figure (D-139): a number out of place could be a one-time code, so the stored text,
 * its fingerprint, the retry check and the text lock all use the masked text. The sender is
 * normalised first (`normalizeSender`), so every comparison, route and stored row uses its one
 * form. Must finish well under 1 s.
 */
export async function ingestSms(ctx: Ctx, given: IngestSmsInput): Promise<IngestSmsResult> {
  validate(given);
  const input = {
    ...given,
    sender: normalizeSender(given.sender),
    ...(given.deliveryId === undefined ? {} : { deliveryId: given.deliveryId.toLowerCase() }),
  };
  // A code never touches the database, whoever sent it: dropped before any lookup (D-132).
  if (isCodeForEverySender(input.text)) return { status: 'dropped', detail: { outcome: 'otp' } };
  const [places, profile] = await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  // Then what the sender's route drops: neither the detector nor the bank's own parser may see one stored.
  const drop = await senderDrop(ctx, input, places);
  if (drop !== null) return { status: 'dropped', detail: { outcome: drop } };
  // D-030/D-048: a text no bank of the user's reads is never stored, not even as 'ignored'.
  const route = await routeSms(ctx, input, { places, profile });
  if (route === null) return { status: 'dropped', detail: { outcome: 'sender_not_allowed' } };
  if ('unclaimed' in route) return storeUnclaimed(ctx, input, profile);
  const { parser, parsed, sender } = route;
  if (parsed.type === 'otp') return { status: 'dropped', detail: { outcome: 'otp' } };
  // Before the first day Nett counts: never stored, audited as the outcome only.
  // An alert's own time where it has one, else when it arrived.
  if (beforeStart('occurredAt' in parsed ? parsed.occurredAt : input.receivedAt, profile)) {
    return { status: 'dropped', detail: { outcome: 'before_start' } };
  }

  // Stored under the bank's sender id, so the same alert with and without a sender is one message.
  const unread = unreadByPlugin(route, { ...input, timeZone: profile.timeZone });
  const body = storedSmsText(input.text, unread);
  const stored = await insertSms(ctx, input, {
    sender,
    body,
    stampedAt: unread?.opening?.stamp ?? null,
  });
  if (stored === null) return { status: 'duplicate' };
  const result = await processSms(
    ctx,
    { id: stored.id, text: body, sender, receivedAt: input.receivedAt },
    { places, profile, parser, parsed, learned: route.learned, ...(unread === null ? {} : { unread }) },
  );
  return {
    status: 'accepted',
    detail: {
      originalId: stored.id,
      outcome: result.outcome,
      ...(result.transactionId === null ? {} : { transactionId: result.transactionId }),
      questionIds: result.questionIds,
      ...(stored.deliveryIdReused ? { deliveryIdReused: true as const } : {}),
    },
  };
}

/**
 * Stores a message once: its fingerprint, then the retry check (`seenBefore`), both over the text
 * as stored. Null when the owner already has it.
 */
async function insertSms(
  ctx: Ctx,
  input: IngestSmsInput,
  stored: { sender: string; body: string; stampedAt: string | null },
): Promise<{ id: string; deliveryIdReused: boolean } | null> {
  const { sender, body } = stored;
  const fingerprint = await sha256Hex(smsFingerprintSource(sender, body, input.receivedAt, input.deliveryId));
  const seen = await seenBefore(ctx, { ...input, text: body, sender }, stored.stampedAt);
  if (seen.duplicate) return null;
  const inserted = maybeOne(
    await ctx.tx<{ id: string }[]>`
      insert into nett.originals (kind, fingerprint, sender, body, received_at, via, device_id, delivery_id)
      values ('sms', ${fingerprint}, ${sender}, ${body}, ${input.receivedAt}, ${input.via},
              ${input.deviceId ?? null}, ${input.deliveryId ?? null})
      on conflict (owner_id, fingerprint) do nothing
      returning id`,
  );
  return inserted ? { id: inserted.id, deliveryIdReused: seen.deliveryIdReused } : null;
}

/**
 * A text two of the person's banks read the opening of (D-139): no bank is guessed and no question
 * can name its sender, so it is stored with every digit masked, under no sender, unread and
 * counted by Capture health.
 */
async function storeUnclaimed(ctx: Ctx, input: IngestSmsInput, profile: Profile): Promise<IngestSmsResult> {
  if (beforeStart(input.receivedAt, profile)) {
    return { status: 'dropped', detail: { outcome: 'before_start' } };
  }
  const unread = unclaimedText(input.text);
  const stored = await insertSms(ctx, input, {
    sender: UNKNOWN_SENDER,
    body: storedSmsText(input.text, unread),
    stampedAt: null,
  });
  if (stored === null) return { status: 'duplicate' };
  await keepUnclaimed(ctx, stored.id, unread);
  return {
    status: 'accepted',
    detail: {
      originalId: stored.id,
      outcome: 'ignored',
      questionIds: [],
      ...(stored.deliveryIdReused ? { deliveryIdReused: true as const } : {}),
    },
  };
}
