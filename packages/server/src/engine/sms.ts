/** Processing a stored SMS original: parse, route, plan, write (ARCHITECTURE.md §5.1 steps 3-7). */
import { planSms } from '@nett/core/reconcile/index.ts';
import type { BankParser, ParsedSms } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { afterPosted } from './hooks.ts';
import { parserBySender } from './parsers.ts';
import { loadPlaces, loadProfile, lockPlace, STATEMENT_KINDS } from './places.ts';
import type { Places, Profile } from './places.ts';
import { routeRef } from './routing.ts';
import { loadSmsInput } from './sms-load.ts';
import { setSmsStatus, writeSmsFeedOverlap, writeSmsPlan } from './sms-write.ts';
import type { SmsWriteResult } from './sms-write.ts';

export interface StoredSms {
  id: string;
  text: string;
  sender: string;
  receivedAt: string;
}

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

/** Whether the user has a live statement place (bank account or card) at this bank. */
export function hasStatementPlace(places: Places, bankCode: string): boolean {
  return places.list.some((p) => STATEMENT_KINDS.has(p.kind) && !p.archived && p.bankCode === bankCode);
}

/** The bank's plug-in, but only when the user has a (live) statement place at that bank (§5.1 step 3). */
export function allowedParser(sender: string, places: Places): BankParser | null {
  const parser = parserBySender(sender);
  if (!parser) return null;
  return hasStatementPlace(places, parser.bankCode) ? parser : null;
}

/** Parses with the plug-in; plug-ins are total, but a throw is still treated as unrecognised. */
export function parseWith(parser: BankParser, sms: StoredSms, timeZone: string): ParsedSms {
  try {
    return parser.parseSms({ text: sms.text, sender: sms.sender, receivedAt: sms.receivedAt, timeZone });
  } catch {
    return { type: 'unrecognised' };
  }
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

/**
 * Steps 3-7 for an SMS that is already stored. Also used to reprocess an unrouted SMS once the
 * user said which account it belongs to.
 */
export async function processSms(
  ctx: Ctx,
  sms: StoredSms,
  preloaded?: { places: Places; profile: Profile; parser: BankParser | null; parsed: ParsedSms | null },
): Promise<SmsWriteResult> {
  const [places, profile] = preloaded
    ? [preloaded.places, preloaded.profile]
    : await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  const parser = preloaded ? preloaded.parser : allowedParser(sms.sender, places);
  if (!parser) {
    await setSmsStatus(ctx, sms.id, 'ignored', { error: 'sender_not_allowed' });
    return { outcome: 'sender_not_allowed', transactionId: null, questionIds: [] };
  }
  const parsed = preloaded?.parsed ?? parseWith(parser, sms, profile.timeZone);
  const meta = { parser: parser.bankCode, version: parser.parserVersion, result: parsed.type };
  if (parsed.type === 'otp' || parsed.type === 'unrecognised') {
    await setSmsStatus(
      ctx,
      sms.id,
      'ignored',
      parsed.type === 'unrecognised' ? { ...meta, captureShape: captureShape(sms.text) } : meta,
    );
    return { outcome: 'ignored', transactionId: null, questionIds: [] };
  }
  const ref = 'account' in parsed ? parsed.account : null;
  const place = ref === null ? null : await routeRef(ctx, places, parser.bankCode, ref);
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
