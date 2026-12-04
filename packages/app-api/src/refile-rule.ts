/**
 * The rule a refile saves (packages/app-api/src/refile.ts): derived exactly as `ruleFromAnswer`
 * derives it, and the identical active rule to reuse instead of stacking a twin.
 */
import { deriveRule } from '@nett/core/rules/index.ts';
import type { RuleDraft } from '@nett/core/rules/index.ts';
import type { Rule } from '@nett/core/types.ts';
import type { Ctx } from '@nett/server';
import { ruleFromRow } from '@nett/server/engine/context.ts';
import type { RuleDbRow } from '@nett/server/engine/context.ts';
import type { TxnSnapshot } from '@nett/server/engine/reclassify.ts';
import { ruleSubjects } from '@nett/server/engine/rule-subjects.ts';
import { jsonValue } from '@nett/server/engine/rows.ts';

/** The rule `ruleFromAnswer` would derive for this payment and action (same subject, same draft). */
export async function draftFor(ctx: Ctx, txn: TxnSnapshot, categoryId: string): Promise<RuleDraft | null> {
  const subjects = await ruleSubjects(ctx, [txn]);
  const subject = subjects.get(txn.id) ?? null;
  return subject === null ? null : deriveRule(subject, { type: 'categorize', categoryId });
}

/**
 * An active rule that matches and files exactly as `draft` would (no amount bounds, same action).
 * A retried POST or a second payment from the same merchant reuses it instead of stacking an
 * identical rule, so Undo with the returned id never leaves a twin running (review-19).
 */
export async function identicalRule(ctx: Ctx, draft: RuleDraft): Promise<Rule | null> {
  const [row] = await ctx.tx<RuleDbRow[]>`
    select id, account_id, match_field, match_op, pattern, direction, amount_min_minor, amount_max_minor,
           action, active, created_at
    from nett.rules
    where active and account_id is not distinct from ${draft.accountId}
      and match_field = ${draft.matchField} and match_op = ${draft.matchOp}
      and pattern = ${draft.pattern} and direction = ${draft.direction}
      and amount_min_minor is null and amount_max_minor is null
      and action = ${ctx.tx.json(jsonValue(draft.action))}::jsonb
    order by created_at
    limit 1`;
  return row === undefined ? null : ruleFromRow(row);
}
