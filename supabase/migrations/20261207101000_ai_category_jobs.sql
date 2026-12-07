-- D-124: one running job per imported question group and currency, with a queued successor
-- when new evidence arrives while the running job has already pinned its request.
alter table nett.ai_jobs add column call_id uuid,
  add column group_currency text check (group_currency ~ '^[A-Z]{3}$'),
  add column request_question_ids uuid[] not null default '{}',
  add foreign key (owner_id, call_id) references nett.ai_calls (owner_id, id) on delete set null (call_id);

-- Imports can enqueue jobs without an urgent push outbox row.
create trigger ai_jobs_dispatch after insert on nett.ai_jobs
  for each statement execute function nett.notifications_dispatch_trg();

create unique index ai_jobs_queued_group_uq on nett.ai_jobs (owner_id, group_key, group_currency)
  where group_key is not null and group_currency is not null and state = 'queued';
create unique index ai_jobs_running_group_uq on nett.ai_jobs (owner_id, group_key, group_currency)
  where group_key is not null and group_currency is not null and state = 'running';

create function nett.ai_job_currency(p_transaction_id uuid) returns text
language sql stable set search_path = '' as $$
  select trim(line.currency) from nett.ledger_lines line
  join nett.accounts a on (a.owner_id, a.id) = (line.owner_id, line.account_id)
  where line.transaction_id = p_transaction_id
    and (a.kind in ('bank', 'credit_card', 'cash', 'wallet', 'investment') or a.system_role = 'unassigned_payment')
  order by line.position, line.id limit 1
$$;

create function nett.ai_question_pending(p_key text) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from nett.questions q join nett.ai_jobs j on j.owner_id = q.owner_id
      and (j.question_id = q.id or (j.group_key = q.group_key
        and j.group_currency = nett.ai_job_currency(q.transaction_id)))
    where p_key = 'question:' || q.id::text and q.status = 'open' and j.state in ('queued', 'running')
      and not exists (select 1 from nett.ai_decisions d where (d.owner_id, d.question_id) = (q.owner_id, q.id))
  )
$$;
revoke all on function nett.ai_job_currency(uuid), nett.ai_question_pending(text) from public, anon;
grant execute on function nett.ai_job_currency(uuid), nett.ai_question_pending(text) to authenticated;

-- The dispatcher can read only the earliest pending time, without reading any owner or alert text.
create function nett.ai_next_push_deadline(p_now timestamptz, p_after timestamptz) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select min(n.created_at + interval '20 seconds') from nett.notifications n
  where n.kind = 'question' and n.sent_at is null and n.claimed_until is null
    and n.created_at > p_now - interval '1 day'
    and (p_after is null or n.created_at + interval '20 seconds' > p_after)
    and nett.ai_question_pending(n.dedupe_key)
$$;
revoke all on function nett.ai_next_push_deadline(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function nett.ai_next_push_deadline(timestamptz, timestamptz) to nett_app, service_role;

create or replace function nett.ai_claim_categories(p_now timestamptz, p_limit integer)
returns table(id uuid, owner_id uuid, question_id uuid, transaction_id uuid, group_key text, group_currency text, attempts integer)
language sql volatile security definer set search_path = '' as $$
  with picked as (
    select j.id from nett.ai_jobs j
    where j.transaction_id is not null
      and ((j.state = 'queued' and not exists (
        select 1 from nett.ai_jobs earlier where earlier.state = 'running'
          and (earlier.owner_id, earlier.group_key, earlier.group_currency) = (j.owner_id, j.group_key, j.group_currency)
      )) or (j.state = 'running' and j.lease_until < p_now))
    order by exists (
      select 1 from nett.questions q
      where (q.owner_id, q.id) = (j.owner_id, j.question_id) and q.urgent
    ) desc, j.created_at, j.id
    limit least(greatest(p_limit, 0), 24)
    for update skip locked
  )
  update nett.ai_jobs j
     set state = 'running', attempts = j.attempts + 1, lease_until = p_now + interval '30 seconds'
    from picked
   where j.id = picked.id
   returning j.id, j.owner_id, j.question_id, j.transaction_id, j.group_key, j.group_currency, j.attempts
$$;

revoke all on function nett.ai_claim_categories(timestamptz, integer) from public, anon, authenticated;
grant execute on function nett.ai_claim_categories(timestamptz, integer) to nett_app, service_role;

-- Day rollover changes the spend bucket. Manual review is needed to lift a cap latch.
alter table nett.ai_settings alter column cap_reenables_next_day set default false;
update nett.ai_settings set cap_reenables_next_day = false where cap_reenables_next_day;
