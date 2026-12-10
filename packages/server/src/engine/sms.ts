/** Processing a stored SMS original: parse, route, plan, write (ARCHITECTURE.md §5.1 steps 3-7). */
import { planSms } from '@nett/core/reconcile/index.ts';
import type { ActionableSms } from '@nett/core/reconcile/index.ts';
import type { AccountRef, BankParser, ParsedSms } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { afterPosted } from './hooks.ts';
import { loadPlaces, loadProfile, lockPlace } from './places.ts';
import type { PlaceRow, Places, Profile } from './places.ts';
import { loadSmsInput } from './sms-load.ts';
import { accountFor, askUnsure } from './sms-unsure.ts';
import { readSms, senderReader } from './sms-reading.ts';
import type { LearnedReading, StoredSms } from './sms-reading.ts';
import { captureShape, unreadOf, unreadRecord } from './sms-unread.ts';
import type { UnreadText } from './sms-unread.ts';
import { setSmsStatus, writeSmsFeedOverlap, writeSmsPlan } from './sms-write.ts';
import type { SmsWriteResult } from './sms-write.ts';

/** The reading helpers, for ingest (one door to the SMS pipeline). */
export {
  hasStatementPlace,
  isCodeForEverySender,
  senderDrop,
  parseWith,
  placeReader,
  readSms,
  senderReader,
} from './sms-reading.ts';
export type { LearnedReading, StoredSms } from './sms-reading.ts';
export {
  keepUnclaimed,
  matchesSignature,
  storedSmsText,
  unclaimedText,
  unreadByPlugin,
} from './sms-unread.ts';
export type { UnreadText } from './sms-unread.ts';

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

const STATUS_OF: Record<SmsWriteResult['outcome'], Parameters<typeof setSmsStatus>[2]> = {
  estimated: 'parsed',
  joined: 'parsed',
  event: 'parsed',
  unrouted: 'unrouted',
  ignored: 'ignored',
  failed: 'failed',
  otp: 'ignored',
  security: 'ignored', // never stored, like otp
  sender_not_allowed: 'ignored',
  before_start: 'ignored', // never stored either, like otp
};

/**
 * What the stored message's parse record says: who read it, how, by which learned wording, and
 * whether its text was stored masked (D-139).
 */
function parseRecord(
  parser: BankParser,
  parsed: ParsedSms,
  learned: LearnedReading | null,
  unread: UnreadText | undefined,
): Record<string, string> {
  const base = {
    parser: parser.bankCode,
    version: parser.parserVersion,
    result: parsed.type,
    ...(unread === undefined ? {} : unreadRecord(unread)),
  };
  if (learned === null) return base;
  return { ...base, learned: learned.id, ...(learned.unsure === null ? {} : { unsure: learned.unsure }) };
}

/** The account reference a reading names, if any. */
function refOf(parsed: ActionableSms): AccountRef | null {
  return 'account' in parsed ? parsed.account : null;
}

/** Whether processing runs the posting hooks itself: a posted payment, unless the answer runs them. */
function postsHooks(
  result: SmsWriteResult,
  deferred: boolean,
): result is SmsWriteResult & { transactionId: string } {
  return result.transactionId !== null && result.outcome !== 'event' && !deferred;
}

/**
 * A message that does not go on to routing: a learned wording that matched but could not read it
 * surely is held, never guessed (D-132), and so is a plug-in's text that opens like its alert but
 * does not read exactly (D-139); a code or a message nothing reads is stored as ignored. Otherwise
 * the reading, narrowed to one that goes on.
 */
async function notRead(
  ctx: Ctx,
  sms: StoredSms,
  read: {
    parsed: ParsedSms;
    learned: LearnedReading | null;
    meta: Record<string, string>;
    places: Places;
    profile: Profile;
    bankCode: string;
    unread: UnreadText | undefined;
  },
): Promise<{ done: SmsWriteResult } | { parsed: ActionableSms }> {
  if (read.learned !== null && read.learned.unsure !== null) {
    const asked = await askUnsure(ctx, {
      sms,
      places: read.places,
      timeZone: read.profile.timeZone,
      bankCode: read.bankCode,
      parse: read.meta,
      held: { reason: 'read', detail: read.learned.unsure },
      reading: read.learned.reading ?? null,
    });
    return { done: asked };
  }
  const { parsed } = read;
  if (parsed.type !== 'otp' && parsed.type !== 'unrecognised') return { parsed };
  if (read.unread?.opening) {
    const { opening } = read.unread;
    const asked = await askUnsure(ctx, {
      sms,
      places: read.places,
      timeZone: read.profile.timeZone,
      bankCode: read.bankCode,
      parse: read.meta,
      held: { reason: 'read', detail: 'alert_not_exact' },
      reading: {
        facts: {
          amount: opening.amount,
          account: opening.account,
          occurredAt: opening.occurredAt,
          merchant: null,
        },
        direction: opening.direction,
        smsKind: null,
      },
    });
    return { done: asked };
  }
  // A cancel whose merchant does not read: its merchant is never trusted, so no purchase is voided
  // by it; the question asks which one on its card was cancelled (D-140).
  if (read.unread?.cancel) {
    return { parsed: { type: 'cancelled', account: read.unread.cancel, merchantPrefix: '' } };
  }
  const shape =
    parsed.type === 'unrecognised' ? { captureShape: read.unread?.shape ?? captureShape(sms.text) } : {};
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
    /** The person's answer runs the posting hooks itself, once (review answerRow). */
    deferHooks?: boolean;
    /** A plug-in's text it could not read, stored masked (ingest, D-139). */
    unread?: UnreadText;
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
  const unread = unreadOf(sms, preloaded?.unread);
  const meta = parseRecord(parser, reading.parsed, reading.learned, unread);
  const read = await notRead(ctx, sms, {
    parsed: reading.parsed,
    learned: reading.learned,
    meta,
    places,
    profile,
    bankCode: parser.bankCode,
    unread,
  });
  if ('done' in read) return read.done;
  const { parsed } = read;
  const place =
    preloaded?.place ??
    (await accountFor(ctx, {
      places,
      bankCode: parser.bankCode,
      account: refOf(parsed),
      sender: sms.sender,
    }));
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
  if (postsHooks(result, preloaded?.deferHooks === true)) await afterPosted(ctx, [result.transactionId]);
  return result;
}
