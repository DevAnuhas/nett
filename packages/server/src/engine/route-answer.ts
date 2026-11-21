/** route_account / new_account answers: link the identifier, then reprocess the SMS that waited. */
import type { AccountRef, OptionAction } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { maybeOne, one } from '../db.ts';
import { NettError } from '../errors.ts';
import { parserByCode } from './parsers.ts';
import { loadProfile, STATEMENT_KINDS } from './places.ts';
import type { Places } from './places.ts';
import { toInstant } from './rows.ts';
import { processSms } from './sms.ts';

export function isAccountRef(value: unknown): value is AccountRef {
  if (typeof value !== 'object' || value === null) return false;
  const kind: unknown = Reflect.get(value, 'kind');
  const ref: unknown = Reflect.get(value, 'value');
  return (
    (kind === 'card_last4' || kind === 'account_suffix' || kind === 'account_number') &&
    typeof ref === 'string'
  );
}

function refName(ref: AccountRef): string {
  return ref.kind === 'card_last4' ? `card •${ref.value}` : `account •${ref.value.slice(-4)}`;
}

type RouteAction = Extract<OptionAction, { type: 'route_account' | 'new_account' }>;

/** The chosen statement place, or a new one named after the bank and the identifier. */
async function routeTarget(
  ctx: Ctx,
  places: Places,
  args: { action: RouteAction; ref: AccountRef; bankCode: string },
): Promise<string> {
  if (args.action.type === 'route_account') {
    const place = places.get(args.action.accountId);
    if (!STATEMENT_KINDS.has(place.kind) || place.archived) {
      throw new NettError('invalid_input', `${place.name} is not a bank or card account`);
    }
    return place.id;
  }
  const profile = await loadProfile(ctx);
  const bankName = parserByCode(args.bankCode)?.displayName ?? args.bankCode;
  const name = `${bankName} ${refName(args.ref)}`.slice(0, 80);
  const row = one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.accounts (kind, name, currency, bank_code, is_spendable)
      values (${args.action.kind}, ${name}, ${profile.baseCurrency}, ${args.bankCode}, ${args.action.kind === 'bank'})
      returning id`,
  );
  return row.id;
}

/** Adds the alias to the chosen (or a new) account, then reprocesses every SMS that waited on it. */
export async function linkRoute(
  ctx: Ctx,
  places: Places,
  args: {
    action: Extract<OptionAction, { type: 'route_account' | 'new_account' }>;
    ref: AccountRef;
    bankCode: string;
    originalIds: readonly string[];
  },
): Promise<void> {
  const accountId = await routeTarget(ctx, places, args);
  const existing = maybeOne(
    await ctx.tx<
      { account_id: string }[]
    >`select account_id from nett.account_aliases where kind = ${args.ref.kind} and value = ${args.ref.value}`,
  );
  if (existing && existing.account_id !== accountId) {
    throw new NettError('conflict', 'that identifier already belongs to another account');
  }
  if (!existing) {
    await ctx.tx`insert into nett.account_aliases (account_id, kind, value) values (${accountId}, ${args.ref.kind}, ${args.ref.value})`;
  }
  const originals = await ctx.tx<{ id: string; body: string; sender: string; received_at: Date }[]>`
    select id, body, sender, received_at from nett.originals
    where id = any(${[...args.originalIds]}::uuid[]) and kind = 'sms' and status = 'unrouted'
    order by received_at, id`;
  for (const o of originals) {
    // oxlint-disable-next-line no-await-in-loop -- SMS are reprocessed in the order they arrived
    await processSms(ctx, { id: o.id, text: o.body, sender: o.sender, receivedAt: toInstant(o.received_at) });
  }
}
