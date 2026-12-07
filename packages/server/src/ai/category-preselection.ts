/** Deterministic choice shown first while a category question is waiting. */
import { compareRules, ruleMatches } from '@nett/core/rules/index.ts';
import type { QuestionOption, RuleAction } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { loadActiveRules, loadHistory } from '../engine/context.ts';
import { loadPlaces } from '../engine/places.ts';
import { ruleSubjects } from '../engine/rule-subjects.ts';
import { jsonValue } from '../engine/rows.ts';
import { categoryPayments } from './category-subject.ts';

function categoryId(action: RuleAction | undefined): string | null {
  return action?.type === 'categorize' ? action.categoryId : null;
}

export async function setCategoryPreselection(
  ctx: Ctx,
  questionId: string,
  options: readonly QuestionOption[],
  selection: { picked: QuestionOption; provenance: 'rule' | 'confirmed' | 'suggested' },
): Promise<void> {
  const { picked, provenance } = selection;
  const ordered = [picked, ...options.filter((option) => option.id !== picked.id)];
  await ctx.tx`
    update nett.questions set options = ${ctx.tx.json(jsonValue(ordered))}, best_option_id = ${picked.id},
      preselected_option_id = ${picked.id}, provenance = ${provenance}
    where id = ${questionId} and status = 'open' and provenance = 'none'`;
}

export async function preselectTrustedCategories(ctx: Ctx, transactionIds: readonly string[]): Promise<void> {
  const questions = await ctx.tx<{ id: string; options: QuestionOption[] }[]>`
    select id, options from nett.questions where transaction_id = any(${[...transactionIds]}::uuid[])
      and status = 'open' and kind = 'categorize' and provenance = 'none'`;
  if (questions.length === 0) return;
  const places = await loadPlaces(ctx);
  const payments = await categoryPayments(
    ctx,
    { questionIds: questions.map((q) => q.id), groupKey: null, currency: null },
    places,
  );
  const [rules, history, subjects] = await Promise.all([
    loadActiveRules(ctx, { ownerOnly: true }),
    loadHistory(
      ctx,
      places,
      payments.flatMap((p) => p.transaction.merchant ?? []),
    ),
    ruleSubjects(
      ctx,
      payments.map(({ transaction }) => transaction),
    ),
  ]);
  const optionsOf = new Map(questions.map(({ id, options }) => [id, options]));
  const orderedRules = rules.toSorted(compareRules);
  for (const { questionId, transaction } of payments) {
    const subject = subjects.get(transaction.id);
    const rule =
      subject === undefined || subject === null
        ? undefined
        : orderedRules.find((item) => item.action.type === 'categorize' && ruleMatches(item, subject));
    const { merchant } = transaction;
    const trusted = merchant === null ? undefined : history.get(merchant)?.[0];
    const chosen = categoryId(rule?.action) ?? categoryId(trusted);
    if (chosen === null) continue;
    const category = places.byId.get(chosen);
    const options = optionsOf.get(questionId);
    if (
      options === undefined ||
      category?.kind !== 'expense' ||
      category.archived ||
      category.systemRole !== null
    ) {
      continue;
    }
    const picked = options.find(
      (option) => option.action.type === 'categorize' && option.action.categoryId === chosen,
    ) ?? {
      id: 'trusted-category',
      label: category.name,
      action: { type: 'categorize', categoryId: category.id },
      rulable: true,
    };
    // oxlint-disable-next-line no-await-in-loop -- write each preselection under the posting transaction
    await setCategoryPreselection(ctx, questionId, options, {
      picked,
      provenance: rule === undefined ? 'confirmed' : 'rule',
    });
  }
}
