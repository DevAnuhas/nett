import { movement } from '@nett/core/ledger/drafts.ts';
import type { BankFeedBatch, BankFeedRow } from './bank-feed-input.ts';
import { feedFacts } from './bank-feed-plan.ts';
import type { FeedDecision } from './bank-feed-plan.ts';
import type { Ctx } from './db.ts';
import { askAbout } from './engine/fresh-questions.ts';
import { refreshGroupKeys } from './engine/group-keys.ts';
import type { Places, Profile } from './engine/places.ts';
import { loadSnapshot } from './engine/reclassify.ts';
import { insertDrafts } from './engine/write.ts';
import type { DraftToWrite } from './engine/write.ts';

function estimate(batch: BankFeedBatch, row: BankFeedRow): DraftToWrite {
  if (row.purchaseDate === undefined || row.description === undefined) {
    throw new Error('Feed estimate lacks purchase facts');
  }
  const debit = row.amount.minor < 0;
  return {
    id: crypto.randomUUID(),
    evidence: [{ role: 'agent' }],
    draft: movement({
      meta: {
        state: 'estimated',
        source: 'agent',
        purchaseDate: row.purchaseDate,
        description: row.description,
        confidence: 30,
      },
      kind: debit ? 'purchase' : 'transfer',
      leg: { place: { by: 'id', accountId: batch.accountId } },
      signedAmount: row.amount.minor,
      currency: row.amount.currency,
      counter: { kind: 'place', place: { by: 'role', role: debit ? 'uncategorised' : 'unidentified' } },
    }),
  };
}

export async function writeBankFeedPlan(
  ctx: Ctx,
  batch: BankFeedBatch,
  plan: { places: Places; profile: Profile; rows: readonly FeedDecision[] },
): Promise<FeedDecision[]> {
  const byOccurrence = new Map(batch.rows.map((row) => [row.occurrenceId, row]));
  const drafts: DraftToWrite[] = [];
  const decisions = plan.rows.map((decision) => {
    if (decision.action !== 'create_estimate') return decision;
    const row = byOccurrence.get(decision.occurrenceId);
    if (row === undefined) throw new Error('Feed estimate occurrence missing');
    const item = estimate(batch, row);
    drafts.push(item);
    return { ...decision, transactionId: item.id };
  });
  await insertDrafts(ctx, plan.places, drafts);
  // Historical observations use the existing question queue without instant push or category jobs.
  const snapshots = await Promise.all(drafts.map(async (item) => loadSnapshot(ctx, plan.places, item.id)));
  await askAbout(ctx, {
    places: plan.places,
    profile: plan.profile,
    txns: snapshots.filter((txn, index) => drafts[index]?.draft.kind === 'purchase'),
    kind: 'categorize',
    push: false,
  });
  await askAbout(ctx, {
    places: plan.places,
    profile: plan.profile,
    txns: snapshots.filter((txn, index) => drafts[index]?.draft.kind === 'transfer'),
    kind: 'transfer_or_spend',
    push: false,
  });
  await refreshGroupKeys(
    ctx,
    drafts.map((item) => item.id),
  );
  const links = decisions.flatMap((decision) => {
    if (decision.action === 'hold' || decision.action === 'observe') return [];
    const row = byOccurrence.get(decision.occurrenceId);
    if (row === undefined || decision.eventKey === null || decision.transactionId === null) {
      throw new Error('Feed link lacks evidence');
    }
    return [
      {
        source_id: batch.sourceId,
        event_key: decision.eventKey,
        facts: feedFacts(row),
        transaction_id: decision.transactionId,
      },
    ];
  });
  if (links.length > 0) await ctx.tx`insert into nett.bank_feed_events ${ctx.tx(links)}`;
  return decisions;
}
