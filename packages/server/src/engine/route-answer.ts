/**
 * Answers about bank SMS: route_account / new_account link the identifier, then reprocess the SMS
 * that waited; sms_out / sms_in / sms_dismiss answer an unsure message (D-132).
 */
import { SMS_KINDS } from '@nett/core/formats/sms.ts';
import type { SmsKind } from '@nett/core/formats/sms.ts';
import type { AccountRef, OptionAction } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { maybeOne, one } from '../db.ts';
import { NettError } from '../errors.ts';
import { parserByCode } from './parsers.ts';
import { loadProfile, STATEMENT_KINDS } from './places.ts';
import type { Places } from './places.ts';
import { answerUnsureSms } from '../formats/unsure-sms.ts';
import { contextString } from './question-rows.ts';
import type { QuestionDbRow } from './question-rows.ts';
import { toInstant, toMinorOrNull } from './rows.ts';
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
  const originals = await ctx.tx<
    { id: string; body: string; sender: string; received_at: Date; cancel_card: string | null }[]
  >`
    select id, body, sender, received_at, parse->>'cancelCard' as cancel_card from nett.originals
    where id = any(${[...args.originalIds]}::uuid[]) and kind = 'sms' and status = 'unrouted'
    order by received_at, id`;
  for (const o of originals) {
    // oxlint-disable-next-line no-await-in-loop -- SMS are reprocessed in the order they arrived
    await processSms(ctx, {
      id: o.id,
      text: o.body,
      sender: o.sender,
      receivedAt: toInstant(o.received_at),
      cancelCard: o.cancel_card,
    });
  }
}

type SmsAnswerAction = Extract<OptionAction, { type: 'sms_out' | 'sms_in' | 'sms_dismiss' }>;

/** The kind a question was asked with, when it is one a wording can have. */
function smsKindOf(text: string | null): SmsKind | null {
  return SMS_KINDS.find((k) => k === text) ?? null;
}

/**
 * An `sms_unsure` answer: the message posts once, through the normal SMS path, on the account and
 * in the direction the option says, for the amount and day the question was asked with; or, "Not a
 * payment", nothing posts. The question's own lock makes a second answer the already-answered
 * refusal; the message's lock makes a stale one change nothing.
 */
export async function applySmsAnswer(
  ctx: Ctx,
  q: QuestionDbRow,
  action: SmsAnswerAction,
): Promise<{ transactionId: string | null }> {
  const originalId = contextString(q.context, 'originalId');
  if (originalId === null) throw new NettError('invalid_input', 'this question has no message');
  if (action.type === 'sms_dismiss') {
    await answerUnsureSms(ctx, { originalId, answer: { kind: 'not_a_transaction' } });
    return { transactionId: null };
  }
  const minor = toMinorOrNull(q.amount_minor);
  const day = contextString(q.context, 'day');
  if (minor === null || q.currency === null || day === null) {
    throw new NettError('invalid_input', 'this question has no amount or day');
  }
  const posted = await answerUnsureSms(
    ctx,
    {
      originalId,
      answer: {
        kind: 'post',
        direction: action.type === 'sms_out' ? 'out' : 'in',
        accountId: action.accountId,
        amount: { minor, currency: q.currency.trim() },
        date: day,
        merchant: contextString(q.context, 'merchant'),
        smsKind: smsKindOf(contextString(q.context, 'kind')),
      },
    },
    { deferHooks: true },
  );
  return { transactionId: posted.transactionId };
}
