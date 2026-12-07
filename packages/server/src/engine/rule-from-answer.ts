/** "Save as a rule": derive the rule from the answered transaction and file other waiting ones (§6.2). */
import { deriveRule, ruleSummary } from '@nett/core/rules/index.ts';
import type { OptionAction, Rule } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { isClassifying } from './answers.ts';
import type { Places } from './places.ts';
import { loadSnapshot } from './reclassify.ts';
import { ruleSubjects } from './rule-subjects.ts';
import { applyRuleToWaiting, insertRule, nameMap } from './rules.ts';

/** Who made a rule outside an answer: the user's agent or the user. */
function actorVia(ctx: Ctx): 'agent' | 'manual' {
  return ctx.actor.type === 'agent_token' || ctx.actor.type === 'oauth' ? 'agent' : 'manual';
}

/**
 * Creates the rule an answer (or an edit) implies and files other waiting transactions. The source
 * transaction is stamped only when a question links it to the rule: undo skips "the one whose
 * answer created it" by that link, and an edit without a question must not be reverted either.
 */
export async function ruleFromAnswer(
  ctx: Ctx,
  places: Places,
  args: {
    questionId: string | null;
    transactionId: string;
    action: OptionAction;
    /** The question group the answer was for (undo then reopens every member). */
    sourceGroupKey?: string | null;
  },
): Promise<{ rule: Rule; summary: string; autoResolved: string[]; filed: string[] } | null> {
  if (!isClassifying(args.action)) return null;
  const txn = await loadSnapshot(ctx, places, args.transactionId);
  const subjects = await ruleSubjects(ctx, [txn]);
  const subject = subjects.get(txn.id) ?? null;
  const draft = subject === null ? null : deriveRule(subject, args.action);
  if (!draft) return null;
  const viaAnswer = args.questionId !== null;
  const createdVia = viaAnswer && ctx.actor.type === 'web' ? 'answer' : actorVia(ctx);
  const rule = await insertRule(ctx, {
    ...draft,
    createdVia,
    sourceQuestionId: args.questionId,
    sourceGroupKey: args.sourceGroupKey ?? null,
  });
  await ctx.tx`update nett.rules set hit_count = hit_count + 1, last_hit_at = ${ctx.now} where id = ${rule.id}`;
  if (viaAnswer) {
    await ctx.tx`update nett.transactions set rule_id = ${rule.id} where id = ${txn.id}`;
    await ctx.tx`update nett.questions set created_rule_id = ${rule.id} where id = ${args.questionId}`;
  }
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
