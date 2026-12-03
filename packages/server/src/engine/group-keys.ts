/**
 * Question groups (contracts-5 §A): questions.group_key on open "what was it?" questions is
 * questionGroupKey of the rule subject an answer's rule would be derived from (rule-subjects.ts),
 * so one answer's rule files every member. Kept in step whenever transactions are posted or change
 * (hooks.ts afterPosted): a statement row confirming an SMS estimate can change the subject.
 */
import { questionGroupKey } from '@nett/core/rules/index.ts';
import type { Ctx } from '../db.ts';
import { loadPlaces } from './places.ts';
import { loadSnapshots } from './reclassify.ts';
import { ruleSubjects } from './rule-subjects.ts';
import { CLASSIFY_KINDS } from './rules.ts';

interface OpenQuestion {
  id: string;
  transaction_id: string;
  group_key: string | null;
}

async function rekey(ctx: Ctx, open: readonly OpenQuestion[]): Promise<number> {
  if (open.length === 0) return 0;
  const places = await loadPlaces(ctx);
  const snapshots = await loadSnapshots(ctx, places, [...new Set(open.map((q) => q.transaction_id))]);
  const subjects = await ruleSubjects(ctx, [...snapshots.values()]);
  const changed = open.flatMap((q) => {
    const subject = subjects.get(q.transaction_id) ?? null;
    const key = subject === null ? null : questionGroupKey(subject);
    return key === q.group_key ? [] : [{ id: q.id, key }];
  });
  if (changed.length === 0) return 0;
  await ctx.tx`
    update nett.questions q set group_key = c.key
    from (select unnest(${changed.map((c) => c.id)}::uuid[]) as id,
                 unnest(${changed.map((c) => c.key)}::text[]) as key) c
    where q.id = c.id`;
  return changed.length;
}

/** Re-keys the open classify questions about these transactions. */
export async function refreshGroupKeys(ctx: Ctx, transactionIds: readonly string[]): Promise<void> {
  if (transactionIds.length === 0) return;
  const open = await ctx.tx<OpenQuestion[]>`
    select id, transaction_id, group_key from nett.questions
    where status = 'open' and kind = any(${[...CLASSIFY_KINDS]}::text[])
      and transaction_id = any(${[...transactionIds]}::uuid[])`;
  await rekey(ctx, open);
}

/** Re-keys every open classify question of the user (the one-off backfill). Idempotent. */
export async function refreshAllGroupKeys(ctx: Ctx): Promise<number> {
  const open = await ctx.tx<OpenQuestion[]>`
    select id, transaction_id, group_key from nett.questions
    where status = 'open' and kind = any(${[...CLASSIFY_KINDS]}::text[]) and transaction_id is not null`;
  return rekey(ctx, open);
}
