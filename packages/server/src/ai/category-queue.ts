/** Owner-scoped AI job writes, after posting has assigned the question's stable group key. */
import type { Ctx } from '../db.ts';
import { AI_POLICY } from './config.ts';

/** Maximum time an urgent question's push waits for a category decision. */
export const CATEGORY_PUSH_WAIT_MS = 20_000;

export interface CategoryLease {
  id: string;
  owner_id: string;
  question_id: string;
  transaction_id: string;
  group_key: string | null;
  group_currency: string | null;
  attempts: number;
}

/**
 * An import starts one job per question group. Other writes run one job per question.
 * The owner can always choose a normal answer while a job is waiting.
 */
export async function enqueueCategoryJobs(
  ctx: Ctx,
  transactionIds: readonly string[],
  live = AI_POLICY.liveInferenceAuthorized && AI_POLICY.disclosureApproved,
): Promise<void> {
  if (!live || transactionIds.length === 0) return;
  await ctx.tx`
    insert into nett.ai_jobs (question_id, transaction_id, group_key, group_currency, created_at)
    select q.id, t.id, case when t.source = 'statement' then q.group_key end,
      case when t.source = 'statement' and q.group_key is not null then nett.ai_job_currency(t.id) end, ${ctx.now}
    from nett.questions q
    join nett.transactions t on (t.owner_id, t.id) = (q.owner_id, q.transaction_id)
    join nett.profiles p on p.owner_id = q.owner_id
    where t.id = any(${[...transactionIds]}::uuid[])
      and q.kind = 'categorize' and q.status = 'open' and t.state <> 'void'
      and p.ai_enabled and not p.is_demo and p.ai_consent_version = ${AI_POLICY.disclosureVersion}
      and nett.ai_gate() is null
      and not exists (select 1 from nett.ai_jobs j where j.question_id = q.id)
      and not exists (
        select 1 from nett.ai_proposals p2
        where p2.question_id = q.id and p2.status = 'open' and p2.source = 'memory'
      )
    order by q.created_at desc, q.id
    on conflict do nothing`;
}

export async function settleCategoryJob(
  ctx: Ctx,
  lease: CategoryLease,
  unavailable: string | null,
): Promise<void> {
  await ctx.tx`
    update nett.ai_jobs set state = ${unavailable === null ? 'done' : 'failed'},
      last_error = ${unavailable}, settled_at = ${ctx.now}, lease_until = null
    where id = ${lease.id} and state = 'running' and attempts = ${lease.attempts}`;
}
