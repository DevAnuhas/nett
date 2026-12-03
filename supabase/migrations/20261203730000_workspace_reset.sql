-- Start over and "Track from" (docs/DECISIONS.md, ARCHITECTURE.md §5, §8.1).
--
-- profiles.track_from: the first day nett counts. Statement rows and SMS before it are not
-- recorded, and no question is raised about anything before it. Null: no start date (everything
-- counts), as before this migration.
alter table nett.profiles add column track_from date;

-- A reset keeps who the owner is and how they reach nett, never the ledger. Every other table with
-- an owner_id is wiped: a table added later is wiped unless it is listed here, and a DB test fails
-- until it is classified (packages/server/test/db/workspace/reset.test.ts).
create or replace function nett.workspace_kept_tables() returns text[]
language sql immutable set search_path = '' as $$
  select array['profiles', 'devices', 'agent_tokens', 'oauth_grants', 'push_subscriptions',
               'audit_log', 'ingest_rate']::text[]
$$;

-- Deletes every row of p_owner in every nett table with an owner_id, except the tables in p_keep.
-- Tables come from the catalog and are deleted in passes until foreign keys stop objecting.
-- Returns the rows deleted per table. Internal: only the definer functions below call it.
create or replace function nett.wipe_owner_rows(p_owner uuid, p_keep text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t record;
  pass integer := 0;
  remaining integer;
  n integer;
  deleted jsonb := '{}'::jsonb;
begin
  loop
    pass := pass + 1;
    for t in
      select c.relname
      from pg_class c join pg_namespace s on s.oid = c.relnamespace
      where s.nspname = 'nett' and c.relkind in ('r', 'p') and not (c.relname = any(p_keep))
        and exists (select 1 from pg_attribute a
                    where a.attrelid = c.oid and a.attname = 'owner_id' and not a.attisdropped)
      order by c.relname
    loop
      begin
        execute format('delete from nett.%I where owner_id = $1', t.relname) using p_owner;
        get diagnostics n = row_count;
        deleted := jsonb_set(deleted, array[t.relname],
                             to_jsonb(coalesce((deleted ->> t.relname)::integer, 0) + n));
      exception when foreign_key_violation then
        null; -- a referencing table still has rows: the next pass removes them first
      end;
    end loop;
    remaining := 0;
    for t in
      select c.relname
      from pg_class c join pg_namespace s on s.oid = c.relnamespace
      where s.nspname = 'nett' and c.relkind in ('r', 'p') and not (c.relname = any(p_keep))
        and exists (select 1 from pg_attribute a
                    where a.attrelid = c.oid and a.attname = 'owner_id' and not a.attisdropped)
    loop
      execute format('select count(*) from nett.%I where owner_id = $1', t.relname) into n using p_owner;
      remaining := remaining + n;
    end loop;
    exit when remaining = 0;
    if pass >= 50 then
      raise exception 'nett.wipe_owner_rows: % rows left after % passes', remaining, pass;
    end if;
  end loop;
  return deleted;
end $$;
revoke all on function nett.wipe_owner_rows(uuid, text[]) from public, anon, authenticated;

-- The demo reset, on the shared wipe (it keeps only the profile).
create or replace function nett.wipe_demo_owner(p_owner uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  deleted integer;
begin
  if p_owner is null
     or not exists (select 1 from nett.profiles where owner_id = p_owner and is_demo) then
    raise exception 'nett.wipe_demo_owner: not a demo workspace' using errcode = '42501';
  end if;
  select coalesce(sum(value::integer), 0) into deleted
  from jsonb_each_text(nett.wipe_owner_rows(p_owner, array['profiles']));
  -- Run the deferred ledger checks now, inside this function: at COMMIT they would run as the
  -- caller (nett_app), which has no table privileges.
  set constraints all immediate;
  -- Fresh system places and categories, exactly as for a new user; the profile keeps is_demo.
  update nett.profiles
     set display_name = null, timezone = 'Asia/Colombo', push_threshold_major = 10000,
         digest_hour = 20, cash_check_weekday = 0, onboarding = '{}'::jsonb, track_from = null
   where owner_id = p_owner;
  perform nett.bootstrap_owner(p_owner);
  return deleted;
end $$;

-- Row counts of the signed-in owner, per owner table (no content): the dry run of a reset, and
-- the check after it.
create or replace function nett.my_workspace_counts() returns table (table_name text, row_count bigint)
language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
  t record;
begin
  if v_owner is null then
    raise exception 'nett.my_workspace_counts: no signed-in owner' using errcode = '42501';
  end if;
  for t in
    select c.relname
    from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'nett' and c.relkind in ('r', 'p')
      and exists (select 1 from pg_attribute a
                  where a.attrelid = c.oid and a.attname = 'owner_id' and not a.attisdropped)
    order by c.relname
  loop
    table_name := t.relname;
    execute format('select count(*) from nett.%I where owner_id = $1', t.relname) into row_count using v_owner;
    return next;
  end loop;
end $$;

-- Start over: wipes the signed-in owner's workspace (everything but the kept tables), sets the
-- first day nett counts, resets onboarding, and re-creates the system places and categories as for
-- a new user. One statement, in the caller's transaction. The demo workspace is refused.
create or replace function nett.reset_my_workspace(p_track_from date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
  v_currency char(3);
  deleted jsonb;
begin
  if v_owner is null then
    raise exception 'nett.reset_my_workspace: no signed-in owner' using errcode = '42501';
  end if;
  select base_currency into v_currency from nett.profiles where owner_id = v_owner and not is_demo;
  if v_currency is null then
    raise exception 'nett.reset_my_workspace: not available in the demo workspace' using errcode = '42501';
  end if;
  deleted := nett.wipe_owner_rows(v_owner, nett.workspace_kept_tables());
  set constraints all immediate;
  update nett.profiles set onboarding = '{}'::jsonb, track_from = p_track_from where owner_id = v_owner;
  perform nett.bootstrap_owner(v_owner, v_currency);
  return deleted;
end $$;

revoke all on function nett.my_workspace_counts() from public, anon;
revoke all on function nett.reset_my_workspace(date) from public, anon;
grant execute on function nett.my_workspace_counts() to authenticated;
grant execute on function nett.reset_my_workspace(date) to authenticated;
