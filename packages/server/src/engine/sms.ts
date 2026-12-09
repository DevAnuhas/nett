/** Processing a stored SMS original: parse, route, plan, write (ARCHITECTURE.md §5.1 steps 3-7). */
import { planSms } from '@nett/core/reconcile/index.ts';
import type { ActionableSms } from '@nett/core/reconcile/index.ts';
import type { BankParser, ParsedSms } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { boundPlace } from '../formats/senders.ts';
import { afterPosted } from './hooks.ts';
import { loadPlaces, loadProfile, lockPlace } from './places.ts';
import type { PlaceRow, Places, Profile } from './places.ts';
import { routeRef } from './routing.ts';
import { loadSmsInput } from './sms-load.ts';
import { readSms, senderReader } from './sms-reading.ts';
import type { LearnedReading, StoredSms } from './sms-reading.ts';
import { holdUnsure, setSmsStatus, writeSmsFeedOverlap, writeSmsPlan } from './sms-write.ts';
import type { SmsWriteResult } from './sms-write.ts';

/** The reading helpers, for ingest (one door to the SMS pipeline). */
export { codeOrSecurity, hasStatementPlace, parseWith, readSms, senderReader } from './sms-reading.ts';
export type { LearnedReading, StoredSms } from './sms-reading.ts';

/**
 * The SMS against the account's bank feed: held, joined to a feed posting (planning and memory
 * see it, with no alert and no AI job, D-128), or null to plan it as usual.
 */
async function feedOverlap(
  ctx: Ctx,
  input: Parameters<typeof writeSmsFeedOverlap>[1],
): Promise<SmsWriteResult | null> {
  const feed = await writeSmsFeedOverlap(ctx, input);
  if (feed !== null && feed.transactionId !== null) {
    await afterPosted(ctx, [feed.transactionId], { quiet: true });
  }
  return feed;
}

/** Classify structure without retaining any part of the message. */
function captureShape(text: string): 'amount' | 'amount_date' | 'date' | 'unlabelled' {
  const normalized = text.normalize('NFKC');
  const amount = /\b(?:[A-Z]{3}|Rs\.?)\s*\p{Nd}+(?:[.,]\p{Nd}+)*/iu.test(normalized);
  const date = /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})\b/u.test(normalized);
  if (amount) return date ? 'amount_date' : 'amount';
  return date ? 'date' : 'unlabelled';
}

const STATUS_OF: Record<SmsWriteResult['outcome'], Parameters<typeof setSmsStatus>[2]> = {
  estimated: 'parsed',
  joined: 'parsed',
  event: 'parsed',
  unrouted: 'unrouted',
  ignored: 'ignored',
  failed: 'failed',
  otp: 'ignored',
  sender_not_allowed: 'ignored',
  before_start: 'ignored', // never stored either, like otp
};

/** What the stored message's parse record says: who read it, how, and by which learned wording. */
function parseRecord(
  parser: BankParser,
  parsed: ParsedSms,
  learned: LearnedReading | null,
): Record<string, string> {
  const base = { parser: parser.bankCode, version: parser.parserVersion, result: parsed.type };
  if (learned === null) return base;
  return { ...base, learned: learned.id, ...(learned.unsure === null ? {} : { unsure: learned.unsure }) };
}

/** The account the message's digits name; else, for a sender the person bound, that account (D-132). */
async function accountOf(
  ctx: Ctx,
  read: { places: Places; parser: BankParser; parsed: ParsedSms; sender: string },
): Promise<PlaceRow | null> {
  const ref = 'account' in read.parsed ? read.parsed.account : null;
  const named = ref === null ? null : await routeRef(ctx, read.places, read.parser.bankCode, ref);
  return named ?? (await boundPlace(ctx, read.sender, read.places));
}

/**
 * A message that does not go on to routing: a learned wording that matched but could not read it
 * surely is held, never guessed (D-132); a code or a message nothing reads is stored as ignored.
 * Otherwise the reading, narrowed to one that goes on.
 */
async function notRead(
  ctx: Ctx,
  sms: StoredSms,
  read: {
    parsed: ParsedSms;
    learned: LearnedReading | null;
    meta: Record<string, string>;
  },
): Promise<{ done: SmsWriteResult } | { parsed: ActionableSms }> {
  if (read.learned !== null && read.learned.unsure !== null) {
    const held = await holdUnsure(ctx, sms.id, read.meta, { reason: 'read', detail: read.learned.unsure });
    return { done: held };
  }
  const { parsed } = read;
  if (parsed.type !== 'otp' && parsed.type !== 'unrecognised') return { parsed };
  const shape = parsed.type === 'unrecognised' ? { captureShape: captureShape(sms.text) } : {};
  await setSmsStatus(ctx, sms.id, 'ignored', { ...read.meta, ...shape });
  return { done: { outcome: 'ignored', transactionId: null, questionIds: [] } };
}

/**
 * Steps 3-7 for an SMS that is already stored. Also used to reprocess an unrouted SMS once the
 * user said which account it belongs to.
 */
export async function processSms(
  ctx: Ctx,
  sms: StoredSms,
  preloaded?: {
    places: Places;
    profile: Profile;
    parser: BankParser | null;
    parsed: ParsedSms | null;
    /** Which learned wording read `parsed`, and whether it read it surely (ingest's own reading). */
    learned?: LearnedReading | null;
    /** The account the person chose for a message they answered (formats/unsure-sms.ts). */
    place?: PlaceRow;
  },
): Promise<SmsWriteResult> {
  const [places, profile] = preloaded
    ? [preloaded.places, preloaded.profile]
    : await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  const parser = preloaded ? preloaded.parser : await senderReader(ctx, sms.sender, places);
  if (!parser) {
    await setSmsStatus(ctx, sms.id, 'ignored', { error: 'sender_not_allowed' });
    return { outcome: 'sender_not_allowed', transactionId: null, questionIds: [] };
  }
  const reading = preloaded?.parsed
    ? { parsed: preloaded.parsed, learned: preloaded.learned ?? null }
    : await readSms(ctx, parser, { sms, profile });
  const meta = parseRecord(parser, reading.parsed, reading.learned);
  const read = await notRead(ctx, sms, { parsed: reading.parsed, learned: reading.learned, meta });
  if ('done' in read) return read.done;
  const { parsed } = read;
  const place = preloaded?.place ?? (await accountOf(ctx, { places, parser, parsed, sender: sms.sender }));
  if (place !== null) await lockPlace(ctx, 'import', place.id);
  const origin = { ...meta, accountId: place?.id ?? null };
  const feed = await feedOverlap(ctx, { place, parsed, profile, originalId: sms.id, parse: origin });
  if (feed !== null) return feed;
  const input = await loadSmsInput(ctx, {
    places,
    profile,
    parser,
    parsed,
    place,
    originalId: sms.id,
    receivedAt: sms.receivedAt,
  });
  const plan = planSms(input);
  const result = await writeSmsPlan(ctx, places, plan, { id: sms.id, placeId: place?.id ?? null });
  await setSmsStatus(
    ctx,
    sms.id,
    STATUS_OF[result.outcome],
    plan.kind === 'ignored' ? { ...origin, error: plan.reason } : origin,
  );
  if (result.transactionId !== null && result.outcome !== 'event') {
    await afterPosted(ctx, [result.transactionId]);
  }
  return result;
}
