/**
 * A bank's SMS sender, in the person's own words (`nett.sms_senders`, D-132): for a bank Nett has
 * no plug-in for, the person says which sender is their bank's and which account it is for. Only
 * then are that sender's texts stored and read; every other unknown sender is still dropped
 * unstored (D-048). A plug-in bank's id stays its own. Every sender is kept and compared in
 * `normalizeSender`'s one form, so "0771234567" bound is "+94 77 123 4567" received.
 */
import { normalizeSender } from '@nett/core/sender.ts';
import type { Ctx } from '../db.ts';
import { assertNotDemo } from '../access.ts';
import { NettError } from '../errors.ts';
import { parserBySender } from '../engine/parsers.ts';
import { loadPlaces, STATEMENT_KINDS } from '../engine/places.ts';
import type { PlaceRow, Places } from '../engine/places.ts';

/** What a sender can be once normalised: a number with its country code, or a name or short code. */
const BINDABLE = /^(?:\+[0-9]{6,15}|[A-Z0-9_]{2,32})$/u;

export interface SmsSender {
  sender: string;
  accountId: string;
}

export async function bindSmsSender(ctx: Ctx, input: SmsSender): Promise<SmsSender> {
  await assertNotDemo(ctx, 'Bank SMS senders');
  const sender = normalizeSender(input.sender);
  if (!BINDABLE.test(sender)) {
    throw new NettError(
      'invalid_input',
      'A bank’s sender is the name or number its messages come from, such as SAMPLEBNK.',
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

/** Removes the person's binding; a sender that was never bound is already unbound. */
export async function unbindSmsSender(ctx: Ctx, sender: string): Promise<void> {
  await assertNotDemo(ctx, 'Bank SMS senders');
  await ctx.tx`delete from nett.sms_senders where sender = ${normalizeSender(sender)}`;
}

/** The person's bound senders, in their one form, by sender. */
export async function listSmsSenders(ctx: Ctx): Promise<SmsSender[]> {
  const rows = await ctx.tx<{ sender: string; account_id: string }[]>`
    select sender, account_id from nett.sms_senders order by sender`;
  return rows.map((r) => ({ sender: r.sender, accountId: r.account_id }));
}

/** The account a sender is bound to, if the person bound it. */
export async function boundAccount(ctx: Ctx, sender: string): Promise<string | null> {
  const [row] = await ctx.tx<{ account_id: string }[]>`
    select account_id from nett.sms_senders where sender = ${normalizeSender(sender)}`;
  return row?.account_id ?? null;
}

/** The live bank account or card a sender is bound to; null when unbound, archived or gone. */
export async function boundPlace(ctx: Ctx, sender: string, places: Places): Promise<PlaceRow | null> {
  const bound = await boundAccount(ctx, sender);
  const place = bound === null ? undefined : places.byId.get(bound);
  return place === undefined || place.archived || !STATEMENT_KINDS.has(place.kind) ? null : place;
}
