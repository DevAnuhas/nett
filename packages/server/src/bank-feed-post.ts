/** Writing a feed apply's planned drafts, event links and questions in the apply's transaction. */
import type { BankFeedBatch } from './bank-feed-input.ts';
import type { FeedDraft } from './bank-feed-drafts.ts';
import { feedFacts } from './bank-feed-plan.ts';
import type { FeedDecision } from './bank-feed-plan.ts';
import type { Ctx } from './db.ts';
import { settleHeldMessages } from './engine/feed-holds.ts';
import { askAbout } from './engine/fresh-questions.ts';
import { afterPosted } from './engine/hooks.ts';
import type { Places, Profile } from './engine/places.ts';
import { loadSnapshot } from './engine/reclassify.ts';
import { bumpRuleHits, insertDrafts } from './engine/write.ts';

export async function writeFeedMovements(
  ctx: Ctx,
  batch: BankFeedBatch,
  plan: {
    places: Places;
    profile: Profile;
    rows: readonly FeedDecision[];
    drafts: ReadonlyMap<string, FeedDraft>;
  },
): Promise<FeedDecision[]> {
  const observations = new Map(batch.rows.map((row) => [row.occurrenceId, row]));
  const written: FeedDraft[] = [];
  const decisions = plan.rows.map((decision) => {
    if (decision.action !== 'create') return decision;
    const item = plan.drafts.get(decision.occurrenceId);
    if (item === undefined) throw new Error('Missing feed draft');
    written.push(item);
    return { ...decision, transactionId: item.id };
  });
  await insertDrafts(
    ctx,
    plan.places,
    written.map((item) => ({ id: item.id, draft: item.draft, evidence: [{ role: 'agent' }] })),
  );
  await bumpRuleHits(
    ctx,
    written.flatMap((item) => item.ruleIds),
  );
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
  // A bank message held over this account becomes evidence of the payment it turns out to be.
  await settleHeldMessages(
    ctx,
    batch.accountId,
    links.map((link) => link.transaction_id),
  );
  for (const kind of ['categorize', 'transfer_or_spend'] as const) {
    const ids = written.filter((item) => item.open === kind).map((item) => item.id);
    // oxlint-disable-next-line no-await-in-loop -- capture the snapshots before writing this group of questions
    const txns = await Promise.all(ids.map(async (id) => loadSnapshot(ctx, plan.places, id)));
    // oxlint-disable-next-line no-await-in-loop -- keep question kinds sequential on this transaction
    await askAbout(ctx, { places: plan.places, profile: plan.profile, txns, kind, push: false });
  }
  // Pay-cycle detection and memory, never an instant alert or an AI job (D-128).
  await afterPosted(
    ctx,
    written.map((item) => item.id),
    { quiet: true },
  );
  return decisions;
}
