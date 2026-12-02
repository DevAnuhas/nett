-- Demo workspace reset (ARCHITECTURE.md §8.1, §8.5): wipe every nett row of a demo owner so the
-- seed can reload the scenario through the real use-cases. The owner keeps its id, so visitors'
-- demo sessions survive the nightly reset.
--
-- Security definer because statement-backed rows are immutable for `authenticated`. It refuses any
-- owner whose profile is not is_demo, and only the runtime role / service role may call it.
-- Tables are discovered from the catalog (every nett table has owner_id), deleting in passes until
-- foreign keys stop objecting, so tables added later are wiped too.
create or replace function nett.wipe_demo_owner(p_owner uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  t record;
  pass integer := 0;
  remaining integer;
  deleted integer := 0;
  n integer;
begin
  if p_owner is null
     or not exists (select 1 from nett.profiles where owner_id = p_owner and is_demo) then
    raise exception 'nett.wipe_demo_owner: not a demo workspace' using errcode = '42501';
  end if;
  loop
    pass := pass + 1;
    for t in
      select c.relname
      from pg_class c join pg_namespace s on s.oid = c.relnamespace
      where s.nspname = 'nett' and c.relkind in ('r', 'p') and c.relname <> 'profiles'
        and exists (select 1 from pg_attribute a
                    where a.attrelid = c.oid and a.attname = 'owner_id' and not a.attisdropped)
      order by c.relname
    loop
      begin
        execute format('delete from nett.%I where owner_id = $1', t.relname) using p_owner;
        get diagnostics n = row_count;
        deleted := deleted + n;
      exception when foreign_key_violation then
        null; -- a referencing table still has rows: the next pass removes them first
      end;
    end loop;
    remaining := 0;
    for t in
      select c.relname
      from pg_class c join pg_namespace s on s.oid = c.relnamespace
      where s.nspname = 'nett' and c.relkind in ('r', 'p') and c.relname <> 'profiles'
        and exists (select 1 from pg_attribute a
                    where a.attrelid = c.oid and a.attname = 'owner_id' and not a.attisdropped)
    loop
      execute format('select count(*) from nett.%I where owner_id = $1', t.relname) into n using p_owner;
      remaining := remaining + n;
    end loop;
    exit when remaining = 0;
    if pass >= 50 then
      raise exception 'nett.wipe_demo_owner: % rows left after % passes', remaining, pass;
    end if;
  end loop;
  -- Run the deferred ledger checks now, inside this function: at COMMIT they would run as the
  -- caller (nett_app), which has no table privileges. The wipe is its own statement, so making the
  -- caller's remaining constraints immediate changes nothing else.
  set constraints all immediate;
  -- Fresh system places and categories, exactly as for a new user; the profile keeps is_demo.
  update nett.profiles
     set display_name = null, timezone = 'Asia/Colombo', push_threshold_major = 10000,
         digest_hour = 20, cash_check_weekday = 0, onboarding = '{}'::jsonb
   where owner_id = p_owner;
  perform nett.bootstrap_owner(p_owner);
  return deleted;
end $$;

-- nett_app is created by 20261202400000_runtime_role.sql (sorts later); create it idempotently.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nett_app') then
    create role nett_app nologin noinherit;
  end if;
end $$;

revoke all on function nett.wipe_demo_owner(uuid) from public, anon, authenticated;
grant execute on function nett.wipe_demo_owner(uuid) to nett_app, service_role;
