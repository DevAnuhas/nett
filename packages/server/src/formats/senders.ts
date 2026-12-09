/**
 * A bank's SMS sender id, in the person's own words (`nett.sms_senders`, D-131): for a bank Nett has
 * no plug-in for, the person says which sender id is their bank's and which account it is for.
 * Only then are that sender's texts stored and read; every other unknown sender is still dropped
 * unstored (D-048). A phone number never vouches for a text, and a plug-in bank's id stays its own.
 */
import type { Ctx } from '../db.ts';
import { NettError } from '../errors.ts';
import { parserBySender } from '../engine/parsers.ts';
import { loadPlaces, STATEMENT_KINDS } from '../engine/places.ts';

const SENDER = /^[A-Z0-9][A-Z0-9 ._-]{1,31}$/u;
const LETTER = /[A-Z]/u;

export interface SmsSender {
  sender: string;
  accountId: string;
}

/** The sender id as stored: trimmed, single-spaced, upper-case. */
export function senderKey(sender: string): string {
  return sender.trim().replaceAll(/\s+/gu, ' ').toUpperCase();
}

export async function bindSmsSender(ctx: Ctx, input: SmsSender): Promise<SmsSender> {
  const sender = senderKey(input.sender);
  if (!SENDER.test(sender) || !LETTER.test(sender)) {
    throw new NettError(
      'invalid_input',
      'A bank’s sender is its name in Messages, such as SAMPLEBNK, not a phone number.',
    );
  }
  if (parserBySender(sender) !== null) {
    throw new NettError('invalid_input', 'Nett already knows this sender’s bank.');
  }
  const places = await loadPlaces(ctx);
  const place = places.get(input.accountId);
  if (!STATEMENT_KINDS.has(place.kind) || place.archived) {
    throw new NettError('invalid_input', 'Bank messages belong to a bank account or a card.');
  }
  await ctx.tx`
    insert into nett.sms_senders (sender, account_id) values (${sender}, ${place.id})
    on conflict (owner_id, sender) do nothing`;
  const [row] = await ctx.tx<
    { account_id: string }[]
  >`select account_id from nett.sms_senders where sender = ${sender}`;
  if (row === undefined || row.account_id !== place.id) {
    throw new NettError('conflict', 'This sender is already set up for another account.');
  }
  return { sender, accountId: place.id };
}

export async function unbindSmsSender(ctx: Ctx, sender: string): Promise<void> {
  await ctx.tx`delete from nett.sms_senders where sender = ${senderKey(sender)}`;
}

/** The account a sender is bound to, if the person bound it. */
export async function boundAccount(ctx: Ctx, sender: string): Promise<string | null> {
  const [row] = await ctx.tx<{ account_id: string }[]>`
    select account_id from nett.sms_senders where sender = ${senderKey(sender)}`;
  return row?.account_id ?? null;
}
