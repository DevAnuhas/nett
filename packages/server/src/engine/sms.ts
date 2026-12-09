/** Processing a stored SMS original: parse, route, plan, write (ARCHITECTURE.md §5.1 steps 3-7). */
import { planSms } from '@nett/core/reconcile/index.ts';
import type { BankParser, ParsedSms } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { afterPosted } from './hooks.ts';
import { loadPlaces, loadProfile } from './places.ts';
import type { Places, Profile } from './places.ts';
import { routeRef } from './routing.ts';
import { jsonValue } from './rows.ts';
import { loadSmsInput } from './sms-load.ts';
import { readSms, senderReader } from './sms-reading.ts';
import type { StoredSms } from './sms-reading.ts';

import { writeSmsPlan } from './sms-write.ts';
import type { SmsWriteResult } from './sms-write.ts';

/** The reading helpers, for ingest (one door to the SMS pipeline). */
export { hasStatementPlace, parseWith, readSms, senderReader } from './sms-reading.ts';
export type { StoredSms } from './sms-reading.ts';

type OriginalStatus = 'parsed' | 'ignored' | 'unrouted' | 'failed';

async function setStatus(
  ctx: Ctx,
  id: string,
  status: OriginalStatus,
  parse: Record<string, unknown>,
): Promise<void> {
  await ctx.tx`update nett.originals set status = ${status}, parse = ${ctx.tx.json(jsonValue(parse))} where id = ${id}`;
}

/** Classify structure without retaining any part of the message. */
function captureShape(text: string): 'amount' | 'amount_date' | 'date' | 'unlabelled' {
  const normalized = text.normalize('NFKC');
  const amount = /\b(?:[A-Z]{3}|Rs\.?)\s*\p{Nd}+(?:[.,]\p{Nd}+)*/iu.test(normalized);
  const date = /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})\b/u.test(normalized);
  if (amount) return date ? 'amount_date' : 'amount';
  return date ? 'date' : 'unlabelled';
}

const STATUS_OF: Record<SmsWriteResult['outcome'], OriginalStatus> = {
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
  const parser = preloaded ? preloaded.parser : await senderReader(ctx, sms.sender, places);
  if (!parser) {
    await setStatus(ctx, sms.id, 'ignored', { error: 'sender_not_allowed' });
    return { outcome: 'sender_not_allowed', transactionId: null, questionIds: [] };
  }
  const reading = preloaded?.parsed
    ? { parsed: preloaded.parsed, learned: null }
    : await readSms(ctx, parser, { sms, profile });
  const { parsed } = reading;
  const meta = {
    parser: parser.bankCode,
    version: parser.parserVersion,
    result: parsed.type,
    ...(reading.learned === null
      ? {}
      : {
          learned: reading.learned.id,
          ...(reading.learned.unsure === null ? {} : { unsure: reading.learned.unsure }),
        }),
  };
  if (parsed.type === 'otp' || parsed.type === 'unrecognised') {
    await setStatus(
      ctx,
      sms.id,
      'ignored',
      parsed.type === 'unrecognised' ? { ...meta, captureShape: captureShape(sms.text) } : meta,
    );
    return { outcome: 'ignored', transactionId: null, questionIds: [] };
  }
  const ref = 'account' in parsed ? parsed.account : null;
  const place = ref === null ? null : await routeRef(ctx, places, parser.bankCode, ref);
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
  await setStatus(
    ctx,
    sms.id,
    STATUS_OF[result.outcome],
    plan.kind === 'ignored' ? { ...meta, error: plan.reason } : meta,
  );
  if (result.transactionId !== null && result.outcome !== 'event') {
    await afterPosted(ctx, [result.transactionId]);
  }
  return result;
}
