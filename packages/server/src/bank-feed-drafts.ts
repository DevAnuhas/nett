/**
 * Feed postings before any write: each create's draft (the person's rules, templates and history,
 * else a question, as for any new entry) and the balance check over the accounts those drafts
 * touch. Every row posts on its own facts; a fee is found like any other payment, never by identity.
 */
import { normalizeMerchant } from '@nett/core/parsers/index.ts';
import type { TxnDraft } from '@nett/core/types.ts';
import type { BankFeedBatch } from './bank-feed-input.ts';
import { feedDate } from './bank-feed-plan.ts';
import type { FeedDecision } from './bank-feed-plan.ts';
import type { Ctx } from './db.ts';
import { loadPlanContext } from './engine/context.ts';
import { entryDraft } from './engine/entry-draft.ts';
import type { Places, Profile } from './engine/places.ts';

/** Where an unclassified feed posting waits: money out on Uncategorised, money in on Unidentified. */
export const FEED_COUNTER_ROLES = ['uncategorised', 'unidentified'];
const MAX_MINOR = BigInt(Number.MAX_SAFE_INTEGER);

export interface FeedDraft {
  id: string;
  draft: TxnDraft;
  open: 'categorize' | 'transfer_or_spend' | null;
  ruleIds: string[];
}

/** The draft of every create, by occurrence id. Reads only: preview and apply both build them. */
export async function feedDrafts(
  ctx: Ctx,
  args: { batch: BankFeedBatch; rows: readonly FeedDecision[]; places: Places; profile: Profile },
): Promise<Map<string, FeedDraft>> {
  const { batch, places, profile } = args;
  const observations = new Map(batch.rows.map((row) => [row.occurrenceId, row]));
  const creates = args.rows.flatMap((decision) => {
    const row = observations.get(decision.occurrenceId);
    return decision.action === 'create' && row !== undefined ? [row] : [];
  });
  const drafts = new Map<string, FeedDraft>();
  if (creates.length === 0) return drafts;
  const merchants = creates.flatMap((row) =>
    row.description === undefined ? [] : [normalizeMerchant(row.description)],
  );
  const context = await loadPlanContext(ctx, { places, profile, bankCode: null, merchants });
  for (const row of creates) {
    const date = feedDate(row);
    if (date === null) throw new Error('A planned feed posting needs a source date');
    // oxlint-disable-next-line no-await-in-loop -- one shared context, so no query runs per row
    const drafted = await entryDraft(ctx, {
      places,
      profile,
      meta: {
        state: 'estimated',
        source: 'agent',
        purchaseDate: date,
        description: row.description ?? 'Bank feed movement',
        merchant: row.description === undefined ? null : normalizeMerchant(row.description),
        confidence: 30,
      },
      leg: { place: { by: 'id', accountId: batch.accountId }, accountId: batch.accountId },
      signedAmount: row.amount.minor,
      currency: row.amount.currency,
      action: null,
      context,
    });
    drafts.set(row.occurrenceId, { id: crypto.randomUUID(), ...drafted });
  }
  return drafts;
}

/**
 * What the preview fingerprint binds of the balances: the account's projected balance after the
 * creates, and whether any balance they touch would leave safe integers. Never the exact balances
 * of shared accounts (Uncategorised, Unidentified, a category), which any unrelated posting moves.
 */
export interface FeedBalanceCheck {
  projected: string | null;
  overflow: boolean;
}

export async function checkFeedBalances(
  ctx: Ctx,
  args: {
    accountId: string;
    places: Places;
    rows: FeedDecision[];
    drafts: ReadonlyMap<string, FeedDraft>;
    currency: string;
  },
): Promise<{ rows: FeedDecision[]; check: FeedBalanceCheck }> {
  const { accountId, places, rows, drafts, currency } = args;
  const deltas = new Map<string, bigint>();
  for (const { draft } of drafts.values()) {
    for (const line of draft.lines) {
      const id = places.resolve(line.place);
      deltas.set(id, (deltas.get(id) ?? 0n) + BigInt(line.amount));
    }
  }
  if (deltas.size === 0) return { rows, check: { projected: null, overflow: false } };
  const balances = await ctx.tx<{ account_id: string; balance: string }[]>`
    select account_id, balance_minor::text as balance from nett.account_balances
    where account_id = any(${[...deltas.keys()]}::uuid[]) and currency = ${currency}
    order by account_id`;
  const before = new Map(balances.map((row) => [row.account_id, BigInt(row.balance)]));
  const overflow = [...deltas].some(([id, minor]) => {
    const total = (before.get(id) ?? 0n) + minor;
    return total < -MAX_MINOR || total > MAX_MINOR;
  });
  const projected = (before.get(accountId) ?? 0n) + (deltas.get(accountId) ?? 0n);
  return {
    rows: overflow
      ? rows.map((row): FeedDecision =>
          row.action === 'create' ? { ...row, action: 'hold', reason: 'balance_limit', eventKey: null } : row,
        )
      : rows,
    check: { projected: projected.toString(), overflow },
  };
}
