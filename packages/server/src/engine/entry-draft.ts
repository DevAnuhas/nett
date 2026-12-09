import { classifiedByActor } from './reclassify.ts';
/** The draft of a manual / agent / receipt entry: given action, else rules / templates / history, else open. */
import { movement } from '@nett/core/ledger/drafts.ts';
import type { DraftMeta } from '@nett/core/ledger/drafts.ts';
import { classifiedDraft } from '@nett/core/reconcile/index.ts';
import { classificationOrigin, classify } from '@nett/core/rules/index.ts';
import type { ClassifyingAction } from '@nett/core/rules/index.ts';
import type { TxnDraft } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import type { PlanContext } from '@nett/core/reconcile/index.ts';
import { loadPlanContext } from './context.ts';
import type { Places, Profile } from './places.ts';

/**
 * The entry's draft: the given action, else rules / templates / history on its merchant and
 * description, else Uncategorised (money out) / Unidentified (money in). `open` says a question is due.
 */
export async function entryDraft(
  ctx: Ctx,
  args: {
    places: Places;
    profile: Profile;
    meta: DraftMeta;
    leg: {
      place: { by: 'id'; accountId: string } | { by: 'role'; role: 'unassigned_payment' };
      accountId: string | null;
    };
    signedAmount: number;
    currency: string;
    action: ClassifyingAction | null;
    /** Loaded once by a caller that drafts many entries (a bank feed batch); else loaded here. */
    context?: PlanContext;
  },
): Promise<{ draft: TxnDraft; open: 'categorize' | 'transfer_or_spend' | null; ruleIds: string[] }> {
  const { meta, signedAmount, currency } = args;
  const leg = { place: args.leg.place };
  if (args.action !== null) {
    return {
      draft: classifiedDraft({
        meta: {
          ...meta,
          classifiedVia: meta.source === 'agent' ? 'agent' : classifiedByActor(ctx.actor.type, 'entry'),
        },
        leg,
        signedAmount,
        currency,
        action: args.action,
      }),
      open: null,
      ruleIds: [],
    };
  }
  const context =
    args.context ??
    (await loadPlanContext(ctx, {
      places: args.places,
      profile: args.profile,
      bankCode: null,
      merchants: meta.merchant === null || meta.merchant === undefined ? [] : [meta.merchant],
    }));
  const c = classify(
    {
      accountId: args.leg.accountId,
      direction: signedAmount < 0 ? 'debit' : 'credit',
      amountMinor: Math.abs(signedAmount),
      merchant: meta.merchant ?? null,
      description: meta.description,
    },
    context.classify,
  );
  const withProject = { ...meta, projectId: meta.projectId ?? c.projectId };
  if (c.source !== 'none') {
    const ruled = {
      ...withProject,
      classifiedVia: classificationOrigin(c, context.classify),
      confidence: c.confidence,
      ruleId: c.source === 'rule' ? c.ruleId : null,
    };
    return {
      draft: classifiedDraft({ meta: ruled, leg, signedAmount, currency, action: c.action }),
      open: null,
      ruleIds: c.appliedRuleIds,
    };
  }
  const out = signedAmount < 0;
  const draft = movement({
    meta: { ...withProject, confidence: 30 },
    kind: out ? 'purchase' : 'transfer',
    leg,
    signedAmount,
    currency,
    counter: { kind: 'place', place: { by: 'role', role: out ? 'uncategorised' : 'unidentified' } },
  });
  return { draft, open: out ? 'categorize' : 'transfer_or_spend', ruleIds: c.appliedRuleIds };
}
