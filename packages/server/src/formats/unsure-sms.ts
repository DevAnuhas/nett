/**
 * Answering a held unsure bank message (D-132, engine/sms-hold.ts), whatever screen asks it: the
 * person says it was money out or in, on which account, for how much and on which day, or that it
 * was not a transaction. The answer posts through the normal SMS path (the bank feed's join and
 * hold included), once: the message's row is locked and an answer to a message no longer held
 * changes nothing (`replay`).
 */
import { dateInZone } from '@nett/core/ledger/dates.ts';
import { normalizeMerchant } from '@nett/core/parsers/merchant.ts';
import { localToIso } from '@nett/core/parsers/shared/dates.ts';
import type { Money, ParsedSms } from '@nett/core/types.ts';
import { NO_ACCOUNT } from '@nett/core/formats/sms.ts';
import type { SmsKind } from '@nett/core/formats/sms.ts';
import type { Ctx } from '../db.ts';
import { NettError } from '../errors.ts';
import { loadPlaces, loadProfile, STATEMENT_KINDS } from '../engine/places.ts';
import type { PlaceRow, Places } from '../engine/places.ts';
import { placeReader, processSms } from '../engine/sms.ts';
import { LEARNED_UNSURE, setSmsStatus } from '../engine/sms-write.ts';

export type UnsureSmsAnswer =
  | { kind: 'not_a_transaction' }
  | {
      kind: 'post';
      direction: 'out' | 'in';
      accountId: string;
      /** Positive; its direction is `direction`. */
      amount: Money;
      /** YYYY-MM-DD in the owner's time zone, not after today. */
      date: string;
      /** As the message names it, when it does; a purchase without one posts as a transfer out. */
      merchant: string | null;
      /** The kind the wording gave: an ATM wording answered "out" posts as a withdrawal. */
      smsKind?: SmsKind | null;
    };

export interface UnsureSmsResult {
  /** True when the message was no longer held: nothing was written. */
  replay: boolean;
  outcome: string | null;
  transactionId: string | null;
}

interface HeldRow {
  id: string;
  sender: string | null;
  body: string | null;
  received_at: Date;
  status: string;
  error: string | null;
}

/** The account the person chose, refused unless it is one of their live bank accounts or cards. */
function chosenPlace(places: Places, accountId: string): PlaceRow {
  const place = places.byId.get(accountId);
  if (place === undefined || place.archived || !STATEMENT_KINDS.has(place.kind)) {
    throw new NettError('invalid_input', 'Bank messages belong to a bank account or a card.');
  }
  return place;
}

const DAY = /^(?<y>\d{4})-(?<m>\d{2})-(?<d>\d{2})$/u;

/** A real calendar day, not after today in the owner's zone, as its local parts. */
function answeredDay(date: string, today: string): { year: number; month: number; day: number } {
  const groups = DAY.exec(date)?.groups;
  const [year, month, day] = [Number(groups?.y), Number(groups?.m), Number(groups?.d)];
  const real = new Date(Date.UTC(year, month - 1, day));
  const valid =
    real.getUTCFullYear() === year && real.getUTCMonth() === month - 1 && real.getUTCDate() === day;
  if (!valid || date > today) throw new NettError('invalid_input', 'Choose the day the payment was made.');
  return { year, month, day };
}

/**
 * The reading the person's answer makes, on the account they chose (its reference routes nothing):
 * money in is a credit; money out is a cash withdrawal for an ATM wording, a purchase where a
 * merchant is named, else a transfer out.
 */
export function answeredReading(
  answer: Extract<UnsureSmsAnswer, { kind: 'post' }>,
  occurredAt: string,
  smsKind: SmsKind | null,
): ParsedSms {
  const account = NO_ACCOUNT;
  const { amount } = answer;
  const merchant = answer.merchant?.trim() ?? '';
  if (answer.direction === 'in') {
    return { type: 'account_credit', account, amount, occurredAt, channel: 'answered' };
  }
  if (smsKind === 'atm_withdrawal') {
    return { type: 'atm_withdrawal', account, location: merchant, amount, occurredAt, feeFolded: false };
  }
  if (merchant === '') return { type: 'transfer_out', account, amount, occurredAt };
  return {
    type: 'card_purchase',
    account,
    merchantRaw: merchant,
    merchant: normalizeMerchant(merchant),
    amount,
    occurredAt,
    channel: 'card',
  };
}

async function lockHeld(ctx: Ctx, originalId: string): Promise<HeldRow> {
  const [row] = await ctx.tx<HeldRow[]>`
    select id, sender, body, received_at, status::text as status, parse->>'error' as error
    from nett.originals where id = ${originalId} and kind = 'sms' for update`;
  if (row === undefined || row.sender === null || row.body === null) {
    throw new NettError('not_found', 'message not found');
  }
  return row;
}

/** Answers a held unsure message. See the module comment. */
export async function answerUnsureSms(
  ctx: Ctx,
  input: { originalId: string; answer: UnsureSmsAnswer },
  opts: { deferHooks?: boolean } = {},
): Promise<UnsureSmsResult> {
  const row = await lockHeld(ctx, input.originalId);
  if (row.status !== 'unrouted' || row.error !== LEARNED_UNSURE) {
    return { replay: true, outcome: null, transactionId: null };
  }
  const { answer } = input;
  if (answer.kind === 'not_a_transaction') {
    await setSmsStatus(ctx, row.id, 'ignored', { answered: 'not_a_transaction' });
    return { replay: false, outcome: 'ignored', transactionId: null };
  }
  if (!Number.isSafeInteger(answer.amount.minor) || answer.amount.minor <= 0) {
    throw new NettError('invalid_input', 'Enter the amount the message is for.');
  }
  const [places, profile] = await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  const place = chosenPlace(places, answer.accountId);
  const day = answeredDay(answer.date, dateInZone(ctx.now, profile.timeZone));
  const occurredAt = localToIso({ ...day, hour: 12, minute: 0, second: 0 }, profile.timeZone);
  const sms = {
    id: row.id,
    text: row.body ?? '',
    sender: row.sender ?? '',
    receivedAt: row.received_at.toISOString(),
  };
  // The chosen account's reader: the answer stands even if the sender was unbound since.
  const parser = placeReader(place);
  const result = await processSms(ctx, sms, {
    places,
    profile,
    parser,
    parsed: answeredReading(answer, occurredAt, answer.smsKind ?? null),
    place,
    ...(opts.deferHooks === true ? { deferHooks: true } : {}),
  });
  return { replay: false, outcome: result.outcome, transactionId: result.transactionId };
}
