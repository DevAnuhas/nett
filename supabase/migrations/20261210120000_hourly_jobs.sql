-- The hourly jobs that need a vendor's key (D-180), and the queue of what an account deletion leaves
-- behind elsewhere.
--
-- nett.call_function: pg_cron calls the `jobs` Edge Function hourly through pg_net, beside
-- nett.call_app (which only reaches the web). Guarded like call_app (20261202300003): nothing is
-- sent without pg_net and the vault secrets `nett_functions_url` and `nett_jobs_secret`.
--
-- nett.job_runs: one row per job per run (job name, start, finish, outcome, counts), for the admin
-- panel's Jobs page. Written by the runner through begin/finish below; pruned after 30 days.
--
-- nett.deletion_followups: what an account deletion must still clean up at a vendor once the auth
-- user is gone: `revenuecat_customer` (the user id), `resend_contact` (Resend's contact id),
-- `apple_token` (Apple's refresh token, sealed). Nothing else about the person. The deletion writes
-- a row on the system path before the auth user goes; the hourly jobs act on it only once the user
-- is confirmed gone, retry with backoff, and give up after 7 days (kept, counted, for an operator).
--
-- Production runbook (once, as postgres), after 20261202300003's:
--   select vault.create_secret('https://<project ref>.supabase.co/functions/v1', 'nett_functions_url');
--   select vault.create_secret('<JOBS_SECRET>', 'nett_jobs_secret');
--   select nett.schedule_jobs();   -- idempotent; also run by this migration

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nett_app') then
    create role nett_app nologin noinherit;
  end if;
end $$;

-- POSTs '{}' to one allow-listed path of a Nett Edge Function. Returns the pg_net request id, or
-- null when pg_net or the secrets are missing. Not a general HTTP client. The jobs run bounded by
-- their own time budget; pg_net waits up to two minutes for the answer.
create or replace function nett.call_function(p_name text, p_path text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  base_url text;
  secret text;
  request_id bigint;
begin
  if p_name is null or p_path is null or (p_name, p_path) not in (('jobs', '/hourly')) then
    raise exception 'nett.call_function: function or path not allowed' using errcode = '22023';
  end if;
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null
     or to_regclass('vault.decrypted_secrets') is null then
    return null;
  end if;
  execute $q$
    select (select decrypted_secret from vault.decrypted_secrets where name = 'nett_functions_url' limit 1),
           (select decrypted_secret from vault.decrypted_secrets where name = 'nett_jobs_secret' limit 1)
  $q$ into base_url, secret;
  if base_url is null or secret is null or base_url !~ '^https?://' then
    return null;
  end if;
  execute $q$
    select net.http_post(
      url := $1,
      body := '{}'::jsonb,
      headers := jsonb_build_object('content-type', 'application/json', 'authorization', 'Bearer ' || $2),
      timeout_milliseconds := 120000)
  $q$ into request_id using rtrim(base_url, '/') || '/' || p_name || p_path, secret;
  return request_id;
end $$;
revoke all on function nett.call_function(text, text) from public, anon, authenticated;
grant execute on function nett.call_function(text, text) to postgres;

create table nett.job_runs (
  id uuid primary key default gen_random_uuid(),
  job text not null check (job ~ '^[a-z][a-z0-9_]{0,30}\.[a-z][a-z0-9_]{0,62}$'),
  started_at timestamptz not null,
  finished_at timestamptz,
  outcome text check (outcome in ('ok', 'error', 'skipped')),
  counts jsonb not null default '{}'::jsonb check (jsonb_typeof(counts) = 'object'),
  -- An error's code or name only (never a message, a body or an id).
  error text check (error is null or error ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  constraint job_runs_finished check ((finished_at is null) = (outcome is null))
);
create index job_runs_job_started_idx on nett.job_runs (job, started_at desc);
alter table nett.job_runs enable row level security;
alter table nett.job_runs force row level security;
revoke all on nett.job_runs from public, anon, authenticated, service_role;

-- Starts a run of one job: its id, or null while a run of the same job started in the last 15
-- minutes has not finished (two runners never do the same work at once). Runs older than 30 days
-- are pruned in the same call.
create function nett.begin_job_run(p_job text, p_started_at timestamptz) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('nett.job_runs:' || p_job, 0));
  delete from nett.job_runs where started_at < p_started_at - interval '30 days';
  if exists (
    select 1 from nett.job_runs
    where job = p_job and finished_at is null and started_at > p_started_at - interval '15 minutes'
  ) then
    return null;
  end if;
  insert into nett.job_runs (job, started_at) values (p_job, p_started_at) returning id into v_id;
  return v_id;
end $$;

-- Finishes a run: its outcome, its counts (numbers only) and an error code. Refuses a run that is
-- unknown or already finished.
create function nett.finish_job_run(
  p_id uuid, p_finished_at timestamptz, p_outcome text, p_counts jsonb, p_error text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(p_counts) <> 'object'
     or exists (select 1 from jsonb_each(p_counts) c where jsonb_typeof(c.value) <> 'number') then
    raise exception 'nett.finish_job_run: counts must be numbers' using errcode = '22023';
  end if;
  update nett.job_runs
  set finished_at = p_finished_at, outcome = p_outcome, counts = p_counts, error = p_error
  where id = p_id and finished_at is null;
  if not found then
    raise exception 'nett.finish_job_run: no such unfinished run' using errcode = '55000';
  end if;
end $$;

create table nett.deletion_followups (
  kind text not null check (kind in ('revenuecat_customer', 'resend_contact', 'apple_token')),
  subject text not null check (length(subject) between 1 and 4096 and subject !~ '[[:cntrl:]]'),
  created_at timestamptz not null,
  -- Failed tries at the vendor (a skip because the user still exists is not one).
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null,
  -- The last failure's code or name only.
  last_error text check (last_error is null or last_error ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  given_up_at timestamptz,
  primary key (kind, subject),
  constraint deletion_followups_revenuecat_id check (
    kind <> 'revenuecat_customer'
    or subject ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  )
);
create index deletion_followups_due_idx on nett.deletion_followups (kind, next_attempt_at)
  where given_up_at is null;
alter table nett.deletion_followups enable row level security;
alter table nett.deletion_followups force row level security;
revoke all on nett.deletion_followups from public, anon, authenticated, service_role;

-- Queues one follow-up, due at once. Queued again (the person deleted again after a deletion that
-- stopped), the row starts over: its 7 days count from this deletion, and a given-up row is
-- waiting again. A job still holding the old row cannot give it up or defer it (both are fenced on
-- created_at).
create function nett.queue_deletion_followup(p_kind text, p_subject text, p_now timestamptz) returns void
language sql security definer set search_path = '' as $$
  insert into nett.deletion_followups as f (kind, subject, created_at, next_attempt_at)
  values (p_kind, p_subject, p_now, p_now)
  on conflict (kind, subject) do update
    set created_at = excluded.created_at, attempts = 0, next_attempt_at = excluded.next_attempt_at,
        last_error = null, given_up_at = null
$$;

-- Claims up to p_limit due rows of one kind, oldest due first: each is leased for 15 minutes (its
-- next_attempt_at moves), so a second runner skips it. The caller then finishes, skips, fails or
-- gives up each one.
create function nett.claim_deletion_followups(p_kind text, p_now timestamptz, p_limit integer)
returns table (subject text, created_at timestamptz, attempts integer)
language plpgsql security definer set search_path = '' as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'nett.claim_deletion_followups: limit must be 1 to 500' using errcode = '22023';
  end if;
  return query
    with due as (
      select f.kind, f.subject from nett.deletion_followups f
      where f.kind = p_kind and f.given_up_at is null and f.next_attempt_at <= p_now
      order by f.next_attempt_at, f.subject
      limit p_limit
      for update skip locked
    )
    update nett.deletion_followups f set next_attempt_at = p_now + interval '15 minutes'
    from due where f.kind = due.kind and f.subject = due.subject
    returning f.subject, f.created_at, f.attempts;
end $$;

-- Done: the vendor removed it (or never had it). The row goes.
create function nett.finish_deletion_followup(p_kind text, p_subject text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from nett.deletion_followups where kind = p_kind and subject = p_subject;
  return found;
end $$;

-- Not yet: due again at p_next_attempt_at. With p_error, a failed try (attempts + 1, last_error);
-- without, a skip (the user still exists), which is not a failure. With p_created_at, only the row
-- the caller claimed: one queued again since is left alone.
create function nett.defer_deletion_followup(
  p_kind text, p_subject text, p_next_attempt_at timestamptz, p_error text,
  p_created_at timestamptz default null
) returns void
language sql security definer set search_path = '' as $$
  update nett.deletion_followups
  set next_attempt_at = p_next_attempt_at,
      attempts = attempts + case when p_error is null then 0 else 1 end,
      last_error = coalesce(p_error, last_error)
  where kind = p_kind and subject = p_subject and given_up_at is null
    and (p_created_at is null or created_at = p_created_at)
$$;

-- Given up (7 days without success): kept, with the last error, for an operator; counted by the
-- admin snapshots; never claimed again unless queued again. With p_created_at, only the row the
-- caller claimed: one queued again meanwhile starts its own 7 days.
create function nett.give_up_deletion_followup(
  p_kind text, p_subject text, p_now timestamptz, p_error text,
  p_created_at timestamptz default null
) returns void
language sql security definer set search_path = '' as $$
  update nett.deletion_followups
  set given_up_at = p_now, last_error = coalesce(p_error, last_error)
  where kind = p_kind and subject = p_subject and given_up_at is null
    and (p_created_at is null or created_at = p_created_at)
$$;

revoke all on function nett.begin_job_run(text, timestamptz),
  nett.finish_job_run(uuid, timestamptz, text, jsonb, text),
  nett.queue_deletion_followup(text, text, timestamptz),
  nett.claim_deletion_followups(text, timestamptz, integer),
  nett.finish_deletion_followup(text, text),
  nett.defer_deletion_followup(text, text, timestamptz, text, timestamptz),
  nett.give_up_deletion_followup(text, text, timestamptz, text, timestamptz)
  from public, anon, authenticated;
grant execute on function nett.begin_job_run(text, timestamptz),
  nett.finish_job_run(uuid, timestamptz, text, jsonb, text),
  nett.queue_deletion_followup(text, text, timestamptz),
  nett.claim_deletion_followups(text, timestamptz, integer),
  nett.finish_deletion_followup(text, text),
  nett.defer_deletion_followup(text, text, timestamptz, text, timestamptz),
  nett.give_up_deletion_followup(text, text, timestamptz, text, timestamptz)
  to nett_app, service_role;

-- The schedule (20261205120000_storage_sweep.sql, unchanged otherwise) gains the hourly jobs at :17,
-- clear of the tick at :07.
create or replace function nett.schedule_jobs() returns text
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron')
     or not exists (select 1 from pg_extension where extname = 'pg_net') then
    return 'skipped: pg_cron and pg_net are not both installed';
  end if;
  execute $c$select cron.schedule('nett-tick', '7 * * * *', $j$select nett.call_app('/api/cron/tick')$j$)$c$;
  execute $c$select cron.schedule('nett-push-sweep', '*/5 * * * *', $j$select nett.call_app('/api/push/dispatch')$j$)$c$;
  execute $c$select cron.schedule('nett-storage-sweep', '37 21 * * *', $j$select nett.call_app('/api/cron/storage-sweep')$j$)$c$;
  execute $c$select cron.schedule('nett-jobs-hourly', '17 * * * *', $j$select nett.call_function('jobs', '/hourly')$j$)$c$;
  return 'scheduled: nett-tick hourly at :07, nett-push-sweep every 5 minutes, nett-storage-sweep daily at 21:37 UTC, nett-jobs-hourly at :17';
end $$;
revoke all on function nett.schedule_jobs() from public, anon, authenticated;
grant execute on function nett.schedule_jobs() to postgres;

select nett.schedule_jobs();
