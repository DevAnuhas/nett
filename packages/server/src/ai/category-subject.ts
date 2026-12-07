import type { Currency } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import type { Places } from '../engine/places.ts';
import { loadSnapshots, moneySide } from '../engine/reclassify.ts';
import type { TxnSnapshot } from '../engine/reclassify.ts';
import { wholeIsOpen } from './explain-subject.ts';

export interface CandidateQuestion {
  id: string;
  transaction_id: string;
}

export interface CategoryPayment {
  questionId: string;
  transaction: TxnSnapshot;
  direction: 'out' | 'in';
  currency: Currency;
}

export async function categoryPayments(
  ctx: Ctx,
  scope: {
    questionIds: readonly string[];
    groupKey: string | null;
    currency: string | null;
    undecidedOnly?: boolean;
  },
  places: Places,
): Promise<CategoryPayment[]> {
  const questions = await ctx.tx<CandidateQuestion[]>`
    select q.id, q.transaction_id from nett.questions q
    where q.status = 'open' and q.kind = 'categorize'
      and q.transaction_id is not null
      and case when ${scope.groupKey}::text is null or ${scope.currency}::text is null then q.id = any(${[...scope.questionIds]}::uuid[])
               else q.group_key = ${scope.groupKey} end
      and not exists (
        select 1 from nett.ai_proposals p
        where p.question_id = q.id and p.status = 'open' and p.source = 'memory'
      )
      and (not ${scope.undecidedOnly === true} or not exists (
        select 1 from nett.ai_decisions d where (d.owner_id, d.question_id) = (q.owner_id, q.id)
      ))
    order by q.created_at desc, q.id`;
  const transactions = await loadSnapshots(
    ctx,
    places,
    questions.map((q) => q.transaction_id),
  );
  return questions.flatMap((q) => {
    const transaction = transactions.get(q.transaction_id);
    if (transaction === undefined || transaction.state === 'void' || !wholeIsOpen(transaction)) return [];
    // Standalone SMS/manual jobs already own their question. An import group can only claim
    // the statement-sourced members its enqueue path would have grouped.
    if (scope.currency !== null && transaction.source !== 'statement') return [];
    const side = moneySide(transaction);
    if (scope.currency !== null && side.currency !== scope.currency) return [];
    return [
      { questionId: q.id, transaction, direction: side.amount < 0 ? 'out' : 'in', currency: side.currency },
    ];
  });
}

export function availableCategories(places: Places): readonly { id: string; name: string }[] {
  return places.list.filter((p) => p.kind === 'expense' && p.systemRole === null && !p.archived);
}

export async function categoryOwnerName(ctx: Ctx): Promise<string | null> {
  const [profile] = await ctx.tx<{ display_name: string | null }[]>`
    select display_name from nett.profiles where owner_id = ${ctx.userId}`;
  return profile?.display_name ?? null;
}
