/** Owner: engine builder. SMS -> inbox original -> estimated transaction / event / question. ARCHITECTURE.md §5.1 */
import { isSmsAlertType } from '@nett/core/parsers/shortcut.ts';
import { sha256Hex, smsFingerprintSource } from '@nett/core/reconcile/index.ts';
import { normalizeSender } from '@nett/core/sender.ts';
import type { BankParser, ParsedSms } from '@nett/core/types.ts';
import type { Ctx } from './db.ts';
import { maybeOne } from './db.ts';
import type { IngestSmsInput, IngestSmsResult } from './contracts.ts';
import { NettError } from './errors.ts';
import { advisoryLock, beforeStart, loadPlaces, loadProfile } from './engine/places.ts';
import { parserBySender, registeredParsers } from './engine/parsers.ts';
import type { Places, Profile } from './engine/places.ts';
import {
  codeOrSecurity,
  hasStatementPlace,
  parseWith,
  processSms,
  readSms,
  senderReader,
} from './engine/sms.ts';
import type { LearnedReading, StoredSms } from './engine/sms.ts';

const MAX_TEXT = 1000;
const MAX_SENDER = 32;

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
}

/**
 * A retry of the same text (a Shortcut retry shifts received_at) within this window of the first
 * receipt is the same message: bank texts print their own minute- or second-level time, so two
 * identical texts this close together are one SMS. A repeated purchase prints a different time.
 */
export const SMS_DUPLICATE_WINDOW_MINUTES = 15;

/** The lock serializing ingests of one (sender, text) for one owner; tests watch pg_locks for it. */
export function smsTextLockKey(ownerId: string, sender: string, text: string): string {
  return `nett.sms:${ownerId}:${normalizeSender(sender)}:${text}`;
}

/**
 * Whether this owner already has this sender's exact text received within ±15 minutes. Takes the
 * (sender, text) lock first, so a retry racing the original waits for it and then sees it.
 */
async function sameTextNearby(ctx: Ctx, input: IngestSmsInput): Promise<boolean> {
  await advisoryLock(ctx, smsTextLockKey(ctx.userId, input.sender, input.text));
  const minutes = `${SMS_DUPLICATE_WINDOW_MINUTES} minutes`;
  const rows = await ctx.tx<{ id: string }[]>`
    select id from nett.originals
    where kind = 'sms' and upper(sender) = ${normalizeSender(input.sender)} and body = ${input.text}
      and received_at between ${input.receivedAt}::timestamptz - ${minutes}::interval
                          and ${input.receivedAt}::timestamptz + ${minutes}::interval
    limit 1`;
  return rows.length > 0;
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
 * Which of the user's banks a text belongs to (§5.1 step 3; D-030 as amended by D-048), or null
 * to drop it unstored:
 *   - its sender is the sender id of a bank the user has: that bank;
 *   - its sender is another bank's id: dropped (a bank the user does not have);
 *   - its sender is a number (a stranger, a short code): dropped;
 *   - no sender, or a contact's name (as some Message automations pass): the one bank the user
 *     has whose parser reads the text as an alert, stored under that bank's sender id. None, or
 *     more than one, and it is dropped: a guess is never stored.
 */
function routeByContent(input: IngestSmsInput, places: Places, timeZone: string): Route | null {
  const { sender } = input;
  const sms = (as: string): StoredSms => ({
    id: '',
    text: input.text,
    sender: as,
    receivedAt: input.receivedAt,
  });
  if (parserBySender(sender) !== null || isNumberShapedSender(sender)) return null;
  const readers = registeredParsers()
    .filter((parser) => hasStatementPlace(places, parser.bankCode))
    .flatMap((parser) => {
      const [bankSender] = parser.smsSenders;
      if (bankSender === undefined) return [];
      const parsed = parseWith(parser, sms(bankSender), timeZone);
      return isSmsAlertType(parsed.type) ? [{ parser, parsed, learned: null, sender: bankSender }] : [];
    });
  const [only, ...others] = readers;
  return only !== undefined && others.length === 0 ? only : null;
}

/**
 * Which of the user's banks a text belongs to, read: by its sender (the bank's plug-in, or a sender
 * the person bound to an account, D-131, each falling back to the learned wordings), else by content.
 */
async function routeSms(
  ctx: Ctx,
  input: IngestSmsInput,
  loaded: { places: Places; profile: Profile },
): Promise<Route | null> {
  const { sender } = input;
  const bySender = await senderReader(ctx, sender, loaded.places);
  if (bySender === null) return routeByContent(input, loaded.places, loaded.profile.timeZone);
  const sms = { id: '', text: input.text, sender, receivedAt: input.receivedAt };
  const { parsed, learned } = await readSms(ctx, bySender, { sms, profile: loaded.profile });
  return { parser: bySender, parsed, learned, sender };
}

/**
 * Idempotent by fingerprint and by the same text within ±15 minutes (a retry). OTPs are dropped
 * before anything is stored, and so are security messages from any sender no plug-in reads (a
 * sender the person bound, D-132). The sender is normalised first (`normalizeSender`), so every
 * comparison, route and stored row uses its one form. Must finish well under 1 s.
 */
export async function ingestSms(ctx: Ctx, raw: IngestSmsInput): Promise<IngestSmsResult> {
  validate(raw);
  const input = { ...raw, sender: normalizeSender(raw.sender) };
  const [places, profile] = await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  // Codes never touch the database: neither the shared detector nor the bank's own parser may see one stored.
  if (await codeOrSecurity(ctx, input, places)) return { status: 'dropped', detail: { outcome: 'otp' } };
  // D-030/D-048: a text no bank of the user's reads is never stored, not even as 'ignored'.
  const route = await routeSms(ctx, input, { places, profile });
  if (route === null) return { status: 'dropped', detail: { outcome: 'sender_not_allowed' } };
  const { parser, parsed, sender } = route;
  if (parsed.type === 'otp') return { status: 'dropped', detail: { outcome: 'otp' } };
  // Before the first day Nett counts: never stored, audited as the outcome only.
  // An alert's own time where it has one, else when it arrived.
  if (beforeStart('occurredAt' in parsed ? parsed.occurredAt : input.receivedAt, profile)) {
    return { status: 'dropped', detail: { outcome: 'before_start' } };
  }

  // Stored under the bank's sender id, so the same alert with and without a sender is one message.
  const sms = { id: '', text: input.text, sender, receivedAt: input.receivedAt };
  const fingerprint = await sha256Hex(smsFingerprintSource(sender, input.text, input.receivedAt));
  if (await sameTextNearby(ctx, { ...input, sender })) return { status: 'duplicate' };
  const inserted = maybeOne(
    await ctx.tx<{ id: string }[]>`
      insert into nett.originals (kind, fingerprint, sender, body, received_at, via, device_id)
      values ('sms', ${fingerprint}, ${sender}, ${input.text}, ${input.receivedAt}, ${input.via}, ${input.deviceId ?? null})
      on conflict (owner_id, fingerprint) do nothing
      returning id`,
  );
  if (!inserted) return { status: 'duplicate' };
  const result = await processSms(
    ctx,
    { ...sms, id: inserted.id },
    { places, profile, parser, parsed, learned: route.learned },
  );
  return {
    status: 'accepted',
    detail: {
      originalId: inserted.id,
      outcome: result.outcome,
      ...(result.transactionId === null ? {} : { transactionId: result.transactionId }),
      questionIds: result.questionIds,
    },
  };
}
