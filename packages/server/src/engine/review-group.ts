/**
 * answerGroup (contracts-5 §A, ARCHITECTURE.md §6.4): one answer files every open question of a
 * group and saves one rule. Atomic (the caller's transaction); membership is recomputed and locked
 * by lockGroupMembers.
 */
import type { Ctx } from '../db.ts';
import type { AnswerGroupInput, AnswerGroupResult } from '../contracts.ts';
import { NettError } from '../errors.ts';
import { chosen, optionSource } from './answer-choice.ts';
import { applyAction, isClassifying } from './answers.ts';
import { afterPosted } from './hooks.ts';
import { loadPlaces } from './places.ts';
import { answerRow, markAnswered } from './review-answer.ts';
import { lockGroupMembers } from './review-queue.ts';
import { bumpRuleHits } from './write.ts';

export async function answerGroupImpl(ctx: Ctx, input: AnswerGroupInput): Promise<AnswerGroupResult> {
  const members = await lockGroupMembers(ctx, input.groupKey);
  const [representative, ...others] = members;
  const source = optionSource(members, input);
  if (representative === undefined || source === undefined) {
    throw new NettError('not_found', 'no open question in this group');
  }
  const pick = chosen(source, input.answer);
  if (!isClassifying(pick.action) || !pick.rulable) {
    throw new NettError(
      'invalid_input',
      'a group answer must file the payments (a category, a person, a split, a transfer or income)',
    );
  }
  if (input.answer.saveAsRule === false) {
    throw new NettError('invalid_input', 'a group answer always saves a rule');
  }
  const places = await loadPlaces(ctx);
  const otherIds = others.map((r) => r.id);
  // Each member stores the action it was filed with: an option id means something else in each
  // member's own list, so history and Undo would otherwise describe another answer.
  const resolved = { custom: pick.action, saveAsRule: true };
  // Every other member first, exactly as answering it alone would (answered, filed at full
  // confidence), so the rule saved below files only payments outside the group.
  await markAnswered(ctx, otherIds, resolved);
  const memberTxns: string[] = [];
  for (const row of others) {
    // oxlint-disable-next-line no-await-in-loop -- each member rewrites its own transaction's lines
    const applied = await applyAction(ctx, places, row, pick);
    if (applied.transactionId !== null) memberTxns.push(applied.transactionId);
  }
  const answered = await answerRow(ctx, places, representative, {
    answer: resolved,
    pick: { ...pick, saveAsRule: true },
    sourceGroupKey: representative.group_key,
  });
  const { rule } = answered;
  if (rule === null) throw new NettError('invalid_input', 'this answer cannot be saved as a rule');
  // The rule is the group's: undo sends every member back to review.
  await ctx.tx`update nett.transactions set rule_id = ${rule.id} where id = any(${memberTxns}::uuid[])`;
  await ctx.tx`update nett.questions set created_rule_id = ${rule.id} where id = any(${otherIds}::uuid[])`;
  await bumpRuleHits(
    ctx,
    memberTxns.map(() => rule.id),
  );
  await afterPosted(ctx, memberTxns);
  const own = answered.transactionId === null ? [] : [answered.transactionId];
  return {
    groupKey: input.groupKey,
    rule,
    resolvedQuestionIds: [...new Set([representative.id, ...otherIds, ...answered.autoResolvedQuestionIds])],
    transactionIds: [...new Set([...own, ...memberTxns, ...answered.filed])],
  };
}
