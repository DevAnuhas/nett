/** Cash counts (ARCHITECTURE.md §5.4): gap = expected - counted, posted as one transaction. */
import { cashGap } from '@nett/core/ledger/drafts.ts';
import { dateInZone } from '@nett/core/ledger/dates.ts';
import type { Ctx } from '../db.ts';
import { one } from '../db.ts';
import type { CashCountResult } from '../contracts.ts';
import { NettError } from '../errors.ts';
import { afterPosted } from './hooks.ts';
import { currencyOf, loadPlaces, loadProfile, lockPlace } from './places.ts';
import type { Places } from './places.ts';
import { toMinor } from './rows.ts';
import { insertDrafts } from './write.ts';

export function sourceOf(ctx: Ctx): 'manual' | 'agent' {
  return ctx.actor.type === 'agent_token' || ctx.actor.type === 'oauth' ? 'agent' : 'manual';
}

export async function cashBalance(ctx: Ctx, accountId: string, currency: string): Promise<number> {
  const [row] = await ctx.tx<{ balance: unknown }[]>`
    select coalesce(sum(balance_minor), 0)::bigint as balance from nett.account_balances
    where account_id = ${accountId} and currency = ${currency}`;
  return toMinor(row?.balance ?? 0);
}

export async function recordCount(
  ctx: Ctx,
  places: Places,
  input: { countedMinor: number; accountId?: string },
): Promise<CashCountResult> {
  if (!Number.isSafeInteger(input.countedMinor) || input.countedMinor < 0) {
    throw new NettError('invalid_input', 'the counted amount must be zero or more');
  }
  const place = input.accountId === undefined ? places.role('cash_wallet') : places.get(input.accountId);
  if (place.kind !== 'cash') throw new NettError('invalid_input', `${place.name} is not a cash wallet`);
  // One count per wallet at a time: two counts reading the same expected balance would both post
  // the gap. The second one waits here, then sees the first count's gap in its expected balance.
  await lockPlace(ctx, 'cash_count', place.id);
  const currency = currencyOf(place);
  const expected = await cashBalance(ctx, place.id, currency);
  const gap = expected - input.countedMinor;
  const profile = await loadProfile(ctx);
  const draft = cashGap({
    meta: { state: 'confirmed', source: sourceOf(ctx), purchaseDate: dateInZone(ctx.now, profile.timeZone) },
    gapMinor: gap,
    currency,
    cash: { by: 'id', accountId: place.id },
  });
  const transactionId = draft ? crypto.randomUUID() : null;
  if (draft && transactionId !== null) {
    await insertDrafts(ctx, places, [{ id: transactionId, draft, evidence: [{ role: sourceOf(ctx) }] }]);
  }
  const row = one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.cash_counts (account_id, counted_minor, expected_minor, gap_minor, transaction_id, counted_at)
      values (${place.id}, ${input.countedMinor}, ${expected}, ${gap}, ${transactionId}, ${ctx.now})
      returning id`,
  );
  return {
    countId: row.id,
    expected: { minor: expected, currency },
    counted: { minor: input.countedMinor, currency },
    gap: { minor: gap, currency },
    transactionId,
  };
}

/** recordCashCount: a count recorded directly also answers the open "How much cash do you have?". */
export async function recordCountAnswering(
  ctx: Ctx,
  input: { countedMinor: number; accountId?: string },
): Promise<CashCountResult> {
  const result = await recordCount(ctx, await loadPlaces(ctx), input);
  await ctx.tx`
    update nett.questions set status = 'answered', answered_at = ${ctx.now}, answered_via = ${ctx.actor.type},
      answer = ${ctx.tx.json({ optionId: 'a', cashCountedMinor: input.countedMinor })}
    where kind = 'cash_count' and status = 'open'`;
  if (result.transactionId !== null) await afterPosted(ctx, [result.transactionId]);
  return result;
}
