/** "Save as a rule": derive the rule from the answered transaction and file other waiting ones (§6.2). */
import { deriveRule, ruleSummary } from '@nett/core/rules/index.ts';
import type { ClassifySubject } from '@nett/core/rules/index.ts';
import type { OptionAction, Rule } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { isClassifying } from './answers.ts';
import type { Places } from './places.ts';
import { loadSnapshot, subjectOf } from './reclassify.ts';
import type { TxnSnapshot } from './reclassify.ts';
import { applyRuleToWaiting, insertRule, nameMap } from './rules.ts';

/**
 * What a rule from this transaction matches on: the statement row's description once the bank
 * confirmed it (the truth names the payee), else the merchant / description. An SMS-only
 * transaction without a merchant names just the bank's channel ("DIGITAL BANKING DIVISION"):
 * no rule, it would file every credit.
 */
async function ruleSubject(ctx: Ctx, txn: TxnSnapshot): Promise<ClassifySubject | null> {
  const base = subjectOf(txn);
  const [row] = await ctx.tx<{ description: string; source: string }[]>`
    select coalesce(sr.description, '') as description, t.source
    from nett.transactions t
    left join nett.evidence e on e.transaction_id = t.id and e.statement_row_id is not null
    left join nett.statement_rows sr on sr.id = e.statement_row_id
    where t.id = ${txn.id}
    order by e.created_at nulls last limit 1`;
  if (row && row.description !== '') return { ...base, description: row.description };
  if (txn.merchant === null && row?.source === 'sms') return null;
  return base;
}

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
  args: { questionId: string | null; transactionId: string; action: OptionAction },
): Promise<{ rule: Rule; summary: string; autoResolved: string[]; filed: string[] } | null> {
  if (!isClassifying(args.action)) return null;
  const txn = await loadSnapshot(ctx, places, args.transactionId);
  const subject = await ruleSubject(ctx, txn);
  const draft = subject === null ? null : deriveRule(subject, args.action);
  if (!draft) return null;
  const viaAnswer = args.questionId !== null;
  const createdVia = viaAnswer ? 'answer' : actorVia(ctx);
  const rule = await insertRule(ctx, { ...draft, createdVia, sourceQuestionId: args.questionId });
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
