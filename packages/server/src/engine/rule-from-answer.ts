/** "Save as a rule": derive the rule from the answered transaction and file other waiting ones (§6.2). */
import { deriveRule, ruleSummary } from '@nett/core/rules/index.ts';
import type { OptionAction, Rule } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { isClassifying } from './answers.ts';
import type { Places } from './places.ts';
import { loadSnapshot, subjectOf } from './reclassify.ts';
import { applyRuleToWaiting, insertRule, nameMap } from './rules.ts';

/** Creates the rule an answer implies, stamps the source transaction, and files other waiting ones. */
export async function ruleFromAnswer(
  ctx: Ctx,
  places: Places,
  args: { questionId: string; transactionId: string; action: OptionAction },
): Promise<{ rule: Rule; summary: string; autoResolved: string[]; filed: string[] } | null> {
  if (!isClassifying(args.action)) return null;
  const txn = await loadSnapshot(ctx, places, args.transactionId);
  const draft = deriveRule(subjectOf(txn), args.action);
  if (!draft) return null;
  const rule = await insertRule(ctx, { ...draft, createdVia: 'answer', sourceQuestionId: args.questionId });
  await ctx.tx`update nett.transactions set rule_id = ${rule.id} where id = ${txn.id}`;
  await ctx.tx`update nett.rules set hit_count = hit_count + 1, last_hit_at = ${ctx.now} where id = ${rule.id}`;
  await ctx.tx`update nett.questions set created_rule_id = ${rule.id} where id = ${args.questionId}`;
  const applied = await applyRuleToWaiting(ctx, places, rule, {
    excludeTransactionIds: [txn.id],
    includeUnclassified: false,
  });
  return {
    rule,
    summary: ruleSummary(rule, await nameMap(ctx, places)),
    autoResolved: applied.questionIds,
    filed: applied.transactionIds,
  };
}
