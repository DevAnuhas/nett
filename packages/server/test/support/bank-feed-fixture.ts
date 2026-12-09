import type { Ctx } from '../../src/db.ts';

export async function seedFeedLineage(ctx: Ctx, accountId: string, transactionId: string): Promise<void> {
  const sourceId = crypto.randomUUID();
  const hash = crypto.randomUUID().replaceAll('-', '').repeat(2);
  await ctx.tx`insert into nett.bank_feed_sources (id, account_id) values (${sourceId}, ${accountId})`;
  await ctx.tx`insert into nett.bank_feed_events (source_id, event_key, facts, transaction_id)
    values (${sourceId}, ${`event:${crypto.randomUUID()}`}, '[-85000,"LKR","2026-11-18","2026-11-17"]', ${transactionId})`;
  await ctx.tx`insert into nett.bank_feed_batches (id, source_id, capture_id, capture_hash,
    preview_fingerprint, capability_hash, receipt)
    values (${crypto.randomUUID()}, ${sourceId}, ${crypto.randomUUID()}, ${hash}, ${hash}, ${hash}, '{}')`;
}
