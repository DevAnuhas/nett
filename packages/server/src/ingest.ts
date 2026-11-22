/** Owner: engine builder. SMS -> inbox original -> estimated transaction / event / question. ARCHITECTURE.md §5.1 */
import { isOtp } from '@nett/core/parsers/index.ts';
import { sha256Hex, smsFingerprintSource } from '@nett/core/reconcile/index.ts';
import type { Ctx } from './db.ts';
import { maybeOne } from './db.ts';
import type { IngestSmsInput, IngestSmsResult } from './contracts.ts';
import { NettError } from './errors.ts';
import { loadPlaces, loadProfile } from './engine/places.ts';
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

/** Idempotent by fingerprint. OTPs are dropped before anything is stored. Must finish well under 1 s. */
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
