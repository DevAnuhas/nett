/** Writing a new entry: the transaction, rule hits, a question when unclassified, the planning hook. */
import type { TxnDraft } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { askAbout } from './fresh-questions.ts';
import { guardBankEntry } from './feed-duplicates.ts';
import { settleHeldMessages } from './feed-holds.ts';
import { afterPosted } from './hooks.ts';
import type { Places, Profile } from './places.ts';
import { loadSnapshot } from './reclassify.ts';
import { bumpRuleHits, insertDrafts } from './write.ts';
import type { EvidenceDraft } from './write.ts';

export async function finishEntry(
  ctx: Ctx,
  args: {
    places: Places;
    profile: Profile;
    draft: TxnDraft;
    evidence: EvidenceDraft[];
    open?: 'categorize' | 'transfer_or_spend' | null;
    ruleIds?: readonly string[];
    /** Add it even if the bank feed may already have it: the person confirmed (manual add only). */
    confirmNotDuplicate?: boolean;
  },
): Promise<string> {
  await guardBankEntry(ctx, args.places, args.draft, { confirmNotDuplicate: args.confirmNotDuplicate });
  const id = crypto.randomUUID();
  await insertDrafts(ctx, args.places, [{ id, draft: args.draft, evidence: args.evidence }]);
  for (const accountId of new Set(args.draft.lines.map((line) => args.places.resolve(line.place)))) {
    // oxlint-disable-next-line no-await-in-loop -- one account at a time, each under its own posting lock
    await settleHeldMessages(ctx, accountId, [id]);
  }
  await bumpRuleHits(ctx, args.ruleIds ?? []);
  if (args.open) {
    const txn = await loadSnapshot(ctx, args.places, id);
    await askAbout(ctx, { places: args.places, profile: args.profile, txns: [txn], kind: args.open });
  }
  await afterPosted(ctx, [id]);
  return id;
}
