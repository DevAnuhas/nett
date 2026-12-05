-- AI questions and memory, phase B2 (docs/ai.md §6, §7, §13.6, §13.7; D-122): what proposals and
-- Remember need beyond B1's schema (20261205500000_ai_questions_memory.sql).
--
-- 1. A fact's original words never change. The owner may update only the fact's words, its split and
--    the time (as ai_decisions allows only corrected_at): the person's own words, the merchant, the
--    source and how it was made stay as Remember wrote them.
-- 2. Open proposals by payment: a write that changes a payment refreshes its open memory proposals
--    (engine/hooks.ts afterPosted), so it looks them up by transaction.
-- 3. The hourly sweep (platform/cron.ts through system.ts): deletes Explain proposals that expired
--    and open proposals whose question is no longer open, and clears a confirmed proposal's words,
--    answers, model output and offer once the clearing time has passed (drafts and ids stay).

-- ---------------------------------------------------------------------------------------------
-- 1. memory_facts: column-level update
-- ---------------------------------------------------------------------------------------------
revoke update on nett.memory_facts from authenticated;
grant update (fact, split, updated_at) on nett.memory_facts to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 2. Open proposals by payment
-- ---------------------------------------------------------------------------------------------
create index ai_proposals_open_transaction_idx on nett.ai_proposals (owner_id, transaction_id)
  where status = 'open';

-- ---------------------------------------------------------------------------------------------
-- 3. The sweep, across owners (no owner is signed in for the hourly tick), or only the owners given
-- (a manual re-run of the tick for some owners; tests, which share one database). Counts only.
-- ---------------------------------------------------------------------------------------------
create or replace function nett.ai_sweep_proposals(
  p_now timestamptz, p_clear_after_days integer, p_owner_ids uuid[] default null
)
returns table (expired integer, orphaned integer, cleared integer)
language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_now is null or p_clear_after_days is null or p_clear_after_days < 1 or p_clear_after_days > 3650 then
    raise exception 'nett.ai_sweep_proposals: a time and 1 to 3650 days' using errcode = '22023';
  end if;
  delete from nett.ai_proposals p
   where p.status = 'open' and p.expires_at is not null and p.expires_at <= p_now
     and (p_owner_ids is null or p.owner_id = any(p_owner_ids));
  get diagnostics expired = row_count;
  delete from nett.ai_proposals p
   where p.status = 'open' and (p_owner_ids is null or p.owner_id = any(p_owner_ids))
     and not exists (select 1 from nett.questions q
                     where q.owner_id = p.owner_id and q.id = p.question_id and q.status = 'open');
  get diagnostics orphaned = row_count;
  update nett.ai_proposals p
     set turns = '[]'::jsonb, model_output = null, remember_offer = null, follow_up = null,
         text_cleared_at = p_now
   where p.confirmed_at is not null and p.text_cleared_at is null
     and p.confirmed_at <= p_now - make_interval(days => p_clear_after_days)
     and (p_owner_ids is null or p.owner_id = any(p_owner_ids));
  get diagnostics cleared = row_count;
  return next;
end $$;

revoke all on function nett.ai_sweep_proposals(timestamptz, integer, uuid[]) from public, anon, authenticated;
grant execute on function nett.ai_sweep_proposals(timestamptz, integer, uuid[]) to nett_app, service_role;
