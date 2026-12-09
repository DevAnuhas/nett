import { movement } from '@nett/core/ledger/drafts.ts';
import { normalizeMerchant } from '@nett/core/parsers/index.ts';
import type { BankFeedBatch, BankFeedRow } from './bank-feed-input.ts';
import { feedDate, feedFacts } from './bank-feed-plan.ts';
import type { FeedDecision } from './bank-feed-plan.ts';
import type { Ctx } from './db.ts';
import { askAbout } from './engine/fresh-questions.ts';
import { refreshGroupKeys } from './engine/group-keys.ts';
import type { Places, Profile } from './engine/places.ts';
import { loadSnapshot } from './engine/reclassify.ts';
import { insertDrafts } from './engine/write.ts';
import type { DraftToWrite } from './engine/write.ts';

const COUNTER_KINDS = { uncategorised: 'purchase', unidentified: 'transfer', bank_fees: 'fee' } as const;
export const FEED_COUNTER_ROLES = Object.keys(COUNTER_KINDS);
const MAX_MINOR = BigInt(Number.MAX_SAFE_INTEGER);

function counter(row: Pick<FeedDecision, 'posting' | 'amount'>) {
  if (row.posting?.role === 'fee') return 'bank_fees' as const;
  return row.amount.minor < 0 ? ('uncategorised' as const) : ('unidentified' as const);
}

export async function checkFeedBalances(
  ctx: Ctx,
  args: { accountId: string; places: Places; rows: FeedDecision[]; currency: string },
): Promise<{ rows: FeedDecision[]; balances: { account_id: string; balance: string }[] }> {
  const { accountId, places, rows, currency } = args;
  const creates = rows.filter((row) => row.action === 'create');
  if (creates.length === 0) return { rows, balances: [] };
  const deltas = new Map<string, bigint>();
  for (const row of creates) {
    const minor = BigInt(row.amount.minor);
    const other = places.role(counter(row)).id;
    deltas.set(accountId, (deltas.get(accountId) ?? 0n) + minor);
    deltas.set(other, (deltas.get(other) ?? 0n) - minor);
  }
  const balances = await ctx.tx<{ account_id: string; balance: string }[]>`
    select account_id, balance_minor::text as balance from nett.account_balances
    where account_id = any(${[...deltas.keys()]}::uuid[]) and currency = ${currency}
    order by account_id`;
  const before = new Map(balances.map((row) => [row.account_id, BigInt(row.balance)]));
  const overflow = [...deltas].some(([id, minor]) => {
    const total = (before.get(id) ?? 0n) + minor;
    return total < -MAX_MINOR || total > MAX_MINOR;
  });
  return {
    rows: overflow
      ? rows.map((row): FeedDecision =>
          row.action === 'create' ? { ...row, action: 'hold', reason: 'balance_limit', eventKey: null } : row,
        )
      : rows,
    balances,
  };
}

function makeDraft(batch: BankFeedBatch, row: BankFeedRow): DraftToWrite {
  const date = feedDate(row);
  if (date === null) throw new Error('A planned feed posting needs a source date');
  const description = row.description ?? (row.posting?.role === 'fee' ? 'Bank fee' : 'Bank feed movement');
  const role = counter({ ...row, posting: row.posting ?? null });
  return {
    id: crypto.randomUUID(),
    evidence: [{ role: 'agent' }],
    draft: movement({
      meta: {
        state: 'estimated',
        source: 'agent',
        purchaseDate: date,
        description,
        merchant: row.description === undefined ? null : normalizeMerchant(row.description),
        confidence: 30,
      },
      kind: COUNTER_KINDS[role],
      leg: { place: { by: 'id', accountId: batch.accountId } },
      signedAmount: row.amount.minor,
      currency: row.amount.currency,
      counter: { kind: 'place', place: { by: 'role', role } },
    }),
  };
}

export async function writeFeedMovements(
  ctx: Ctx,
  batch: BankFeedBatch,
  plan: { places: Places; profile: Profile; rows: readonly FeedDecision[] },
): Promise<FeedDecision[]> {
  const observations = new Map(batch.rows.map((row) => [row.occurrenceId, row]));
  const drafts: DraftToWrite[] = [];
  const decisions = plan.rows.map((decision) => {
    if (decision.action !== 'create') return decision;
    const row = observations.get(decision.occurrenceId);
    if (row === undefined) throw new Error('Missing feed occurrence');
    const item = makeDraft(batch, row);
    drafts.push(item);
    return { ...decision, transactionId: item.id };
  });
  await insertDrafts(ctx, plan.places, drafts);
  const links = decisions.flatMap((decision) => {
    if (decision.action !== 'create' && decision.action !== 'link') return [];
    const row = observations.get(decision.occurrenceId);
    if (row === undefined || decision.eventKey === null || decision.transactionId === null) {
      throw new Error('Feed link lacks evidence');
    }
    return [
      {
        source_id: batch.sourceId,
        event_key: decision.eventKey,
        facts: feedFacts(row),
        transaction_id: decision.transactionId,
        feed_created: decision.action === 'create',
        booked_on: row.bookingDate ?? null,
      },
    ];
  });
  if (links.length > 0) await ctx.tx`insert into nett.bank_feed_events ${ctx.tx(links)}`;
  for (const kind of ['purchase', 'transfer'] as const) {
    const ids = drafts.filter((item) => item.draft.kind === kind).map((item) => item.id);
    // oxlint-disable-next-line no-await-in-loop -- capture the snapshots before writing this group of questions
    const txns = await Promise.all(ids.map(async (id) => loadSnapshot(ctx, plan.places, id)));
    // oxlint-disable-next-line no-await-in-loop -- keep question kinds sequential on this transaction
    await askAbout(ctx, {
      ...plan,
      txns,
      kind: kind === 'purchase' ? 'categorize' : 'transfer_or_spend',
      push: false,
    });
  }
  await refreshGroupKeys(
    ctx,
    drafts.map((item) => item.id),
  );
  return decisions;
}
