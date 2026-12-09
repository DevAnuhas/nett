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
    /** Record it even if the bank feed may already have it: the person confirmed (add, receipt, settle-up). */
    confirmNotDuplicate?: boolean;
    /**
     * A manual add only: a bank message held over a guarded account that this payment passes the
     * SMS join's test for becomes its evidence (D-128). Settlements and receipts never take one.
     */
    settleHeld?: boolean;
  },
): Promise<string> {
  const guarded = await guardBankEntry(ctx, args.places, args.draft, {
    confirmNotDuplicate: args.confirmNotDuplicate,
  });
  const id = crypto.randomUUID();
  await insertDrafts(ctx, args.places, [{ id, draft: args.draft, evidence: args.evidence }]);
  for (const accountId of args.settleHeld === true ? guarded : []) {
    // oxlint-disable-next-line no-await-in-loop -- one guarded account at a time, its posting lock held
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
