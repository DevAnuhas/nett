-- The scheduled clean-up of stored files nothing owns (D-119): what it asks across owners, its run
-- record, and its daily schedule. Called by the runtime role nett_app (D-021) through
-- packages/server/src/system.ts; service_role may execute the functions too, like every system
-- function here. anon and authenticated may not.
--
-- nett.auth_users_absent: of the owner ids Storage holds folders for, the ones no auth user has.
-- Those folders are what an account deletion leaves when an upload lands after its sweep (D-107).
--
-- nett.start_over_leftovers: owners who still exist whose last failed Start over removal of stored
-- files (outcome rows web.start_over_files / app.reset_workspace_files, outcome error; D-114) is not
-- yet covered by the clean-up's own row, system.start_over_files_removed. That row names the failure
-- it covers (detail.through, the failed_at this function answered, to the millisecond), never the
-- time it was written: a failure after the one a run retried stays listed. Times are compared to the
-- millisecond, as JavaScript holds them. A partial index keeps it from reading the rest of the
-- activity log.
--
-- nett.storage_sweeps: one row per run, on the system side: when, whether it was a dry run, its
-- counts per part, whether a cap stopped it short, and the owner ids of part 1 (random UUIDs of gone
-- accounts). Never a path or a file name, never a live owner's id. Rows older than 30 days are pruned
-- when a run begins. An unfinished row younger than 15 minutes holds off another run; an older one
-- is a run the platform cut off, left for an operator to see. RLS is on and forced with no policies
-- and no role has table privileges, so no user can read or write it (the RLS suite lists it as a
-- system table, packages/server/test/db/rls/probes.ts).

create table nett.storage_sweeps (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null,
  finished_at timestamptz,
  dry_run boolean not null,
  -- {"goneOwners": {folders, found, owners, objects, young, failed, refused},
  --  "startOver": {found, owners, objects, referenced, failed}}
  counts jsonb,
  capped boolean,
  gone_owner_ids uuid[] not null default '{}',
  check ((finished_at is null) = (counts is null) and (counts is null) = (capped is null)),
  check (counts is null or jsonb_typeof(counts) = 'object')
);
create index storage_sweeps_started_at_idx on nett.storage_sweeps (started_at);
alter table nett.storage_sweeps enable row level security;
alter table nett.storage_sweeps force row level security;
revoke all on nett.storage_sweeps from public, anon, authenticated;

-- nett_app is created by 20261202400000_runtime_role.sql; create it the same idempotent way so the
-- grants below apply on any database.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nett_app') then
    create role nett_app nologin noinherit;
  end if;
end $$;

-- Start over's outcome rows and the clean-up's, per owner by time.
create index audit_log_start_over_files_idx on nett.audit_log (owner_id, at)
  where action in ('web.start_over_files', 'app.reset_workspace_files', 'system.start_over_files_removed');

create or replace function nett.auth_users_absent(p_ids uuid[])
returns setof uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_ids is null or cardinality(p_ids) > 1000 then
    raise exception 'between 0 and 1000 ids per call' using errcode = '22023';
  end if;
  return query
    select distinct i.id from unnest(p_ids) as i(id)
    where i.id is not null and not exists (select 1 from auth.users u where u.id = i.id)
    order by 1;
end;
$$;

create or replace function nett.start_over_leftovers(p_before timestamptz, p_limit integer)
returns table (owner_id uuid, failed_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_before is null or p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'a time and a limit of 1 to 1000' using errcode = '22023';
  end if;
  return query
    select f.owner_id, date_trunc('milliseconds', max(f.at)) as failed_at
    from nett.audit_log f
    where f.action in ('web.start_over_files', 'app.reset_workspace_files')
      and f.outcome = 'error'
      and f.at < p_before
      and exists (select 1 from auth.users u where u.id = f.owner_id)
      and not exists (
        select 1 from nett.audit_log c
        where c.owner_id = f.owner_id
          and c.action = 'system.start_over_files_removed'
          and c.outcome = 'ok'
          -- Only a well-formed time covers anything: a row without one hides nothing. CASE, not AND,
          -- so the cast never runs on anything else.
          and case
                when c.detail->>'through' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$'
                then (c.detail->>'through')::timestamptz
              end >= date_trunc('milliseconds', f.at))
    group by f.owner_id
    order by 2, 1
    limit p_limit;
end;
$$;

create or replace function nett.begin_storage_sweep(p_started_at timestamptz, p_dry_run boolean)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if p_started_at is null or p_dry_run is null then
    raise exception 'a start time and the dry-run flag' using errcode = '22023';
  end if;
  -- One run at a time: two begins wait here for each other, so only one sees no running row.
  perform pg_advisory_xact_lock(hashtextextended('nett.storage_sweeps', 0));
  delete from nett.storage_sweeps s where s.started_at < p_started_at - interval '30 days';
  if exists (
    select 1 from nett.storage_sweeps s
    where s.finished_at is null and s.started_at > p_started_at - interval '15 minutes'
  ) then
    return null;
  end if;
  insert into nett.storage_sweeps (started_at, dry_run) values (p_started_at, p_dry_run)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function nett.finish_storage_sweep(
  p_id uuid, p_finished_at timestamptz, p_counts jsonb, p_gone_owner_ids uuid[], p_capped boolean
)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_finished_at is null or p_counts is null or jsonb_typeof(p_counts) <> 'object' or p_capped is null then
    raise exception 'a finish time, counts and the capped flag' using errcode = '22023';
  end if;
  update nett.storage_sweeps s
  set finished_at = p_finished_at, counts = p_counts, capped = p_capped,
      gone_owner_ids = coalesce(p_gone_owner_ids, '{}')
  where s.id = p_id and s.finished_at is null;
  if not found then
    raise exception 'no unfinished run with that id' using errcode = '55000';
  end if;
end;
$$;

revoke all on function nett.auth_users_absent(uuid[]) from public, anon, authenticated;
revoke all on function nett.start_over_leftovers(timestamptz, integer) from public, anon, authenticated;
revoke all on function nett.begin_storage_sweep(timestamptz, boolean) from public, anon, authenticated;
revoke all on function nett.finish_storage_sweep(uuid, timestamptz, jsonb, uuid[], boolean)
  from public, anon, authenticated;
grant execute on function nett.auth_users_absent(uuid[]) to nett_app, service_role;
grant execute on function nett.start_over_leftovers(timestamptz, integer) to nett_app, service_role;
grant execute on function nett.begin_storage_sweep(timestamptz, boolean) to nett_app, service_role;
grant execute on function nett.finish_storage_sweep(uuid, timestamptz, jsonb, uuid[], boolean)
  to nett_app, service_role;

-- The schedule (20261202300003_scheduled_jobs.sql, unchanged otherwise): call_app may now post to
-- the clean-up's route, and schedule_jobs adds it daily at 21:37 UTC (03:07 in Colombo), clear of the
-- hourly tick at :07. Both stay guarded: nothing is scheduled or sent without pg_cron, pg_net and the
-- vault secrets.
create or replace function nett.call_app(p_path text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  app_url text;
  secret text;
  request_id bigint;
begin
  if p_path is null or p_path not in ('/api/cron/tick', '/api/push/dispatch', '/api/cron/storage-sweep') then
    raise exception 'nett.call_app: path not allowed' using errcode = '22023';
  end if;
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null
     or to_regclass('vault.decrypted_secrets') is null then
    return null;
  end if;
  execute $q$
    select (select decrypted_secret from vault.decrypted_secrets where name = 'nett_app_url' limit 1),
           (select decrypted_secret from vault.decrypted_secrets where name = 'nett_cron_secret' limit 1)
  $q$ into app_url, secret;
  if app_url is null or secret is null or app_url !~ '^https?://' then
    return null;
  end if;
  execute $q$
    select net.http_post(
      url := $1,
      body := '{}'::jsonb,
      headers := jsonb_build_object('content-type', 'application/json', 'authorization', 'Bearer ' || $2),
      timeout_milliseconds := 10000)
  $q$ into request_id using rtrim(app_url, '/') || p_path, secret;
  return request_id;
end $$;
revoke all on function nett.call_app(text) from public, anon, authenticated;
grant execute on function nett.call_app(text) to postgres;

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
  return 'scheduled: nett-tick hourly at :07, nett-push-sweep every 5 minutes, nett-storage-sweep daily at 21:37 UTC';
end $$;
revoke all on function nett.schedule_jobs() from public, anon, authenticated;
grant execute on function nett.schedule_jobs() to postgres;

select nett.schedule_jobs();
