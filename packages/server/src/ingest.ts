/** Owner: engine builder. SMS -> inbox original -> estimated transaction / event / question. ARCHITECTURE.md §5.1 */
import { isOtp } from '@nett/core/parsers/index.ts';
import { sha256Hex, smsFingerprintSource } from '@nett/core/reconcile/index.ts';
import type { Ctx } from './db.ts';
import { maybeOne } from './db.ts';
import type { IngestSmsInput, IngestSmsResult } from './contracts.ts';
import { NettError } from './errors.ts';
import { advisoryLock, loadPlaces, loadProfile } from './engine/places.ts';
import { allowedParser, parseWith, processSms } from './engine/sms.ts';

const MAX_TEXT = 1000;
const MAX_SENDER = 32;

function validate(input: IngestSmsInput): void {
  if (input.text.length === 0 || input.text.length > MAX_TEXT) {
    throw new NettError('invalid_input', 'text must be 1-1000 characters');
  }
  if (input.sender.trim().length === 0 || input.sender.length > MAX_SENDER) {
    throw new NettError('invalid_input', 'sender must be 1-32 characters');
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
  return `nett.sms:${ownerId}:${sender.trim().toUpperCase()}:${text}`;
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
    where kind = 'sms' and upper(sender) = ${input.sender.trim().toUpperCase()} and body = ${input.text}
      and received_at between ${input.receivedAt}::timestamptz - ${minutes}::interval
                          and ${input.receivedAt}::timestamptz + ${minutes}::interval
    limit 1`;
  return rows.length > 0;
}

/** Idempotent by fingerprint and by the same text within ±15 minutes (a retry). OTPs are dropped before anything is stored. Must finish well under 1 s. */
export async function ingestSms(ctx: Ctx, input: IngestSmsInput): Promise<IngestSmsResult> {
  validate(input);
  // OTPs never touch the database: neither the shared detector nor the bank's own parser may see one stored.
  if (isOtp(input.text)) return { status: 'dropped', detail: { outcome: 'otp' } };
  const [places, profile] = await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  const parser = allowedParser(input.sender, places);
  // D-030: a sender the user has no bank place for is never stored, not even as 'ignored'.
  if (parser === null) return { status: 'dropped', detail: { outcome: 'sender_not_allowed' } };
  const sms = { id: '', text: input.text, sender: input.sender, receivedAt: input.receivedAt };
  const parsed = parseWith(parser, sms, profile.timeZone);
  if (parsed.type === 'otp') return { status: 'dropped', detail: { outcome: 'otp' } };

  const fingerprint = await sha256Hex(smsFingerprintSource(input.sender, input.text, input.receivedAt));
  if (await sameTextNearby(ctx, input)) return { status: 'duplicate' };
  const inserted = maybeOne(
    await ctx.tx<{ id: string }[]>`
      insert into nett.originals (kind, fingerprint, sender, body, received_at, via, device_id)
      values ('sms', ${fingerprint}, ${input.sender.trim()}, ${input.text}, ${input.receivedAt}, ${input.via}, ${input.deviceId ?? null})
      on conflict (owner_id, fingerprint) do nothing
      returning id`,
  );
  if (!inserted) return { status: 'duplicate' };
  const result = await processSms(ctx, { ...sms, id: inserted.id }, { places, profile, parser, parsed });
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
