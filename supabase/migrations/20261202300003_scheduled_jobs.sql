-- Scheduled jobs and instant push (ARCHITECTURE.md §8.4, §8.5): pg_cron and a notifications
-- trigger call the web app's routes through pg_net, authenticated with CRON_SECRET.
--
-- Guarded: nothing is scheduled unless pg_cron and pg_net are installed, and no request is made
-- unless the vault holds `nett_app_url` and `nett_cron_secret`. A bare database (CI) migrates and
-- runs unchanged; inserting a notification never fails because of any of this.
--
-- Production runbook (once, as postgres):
--   1. enable pg_cron and pg_net (Dashboard > Database > Extensions)
--   2. select vault.create_secret('https://<app host>', 'nett_app_url');
--      select vault.create_secret('<CRON_SECRET>', 'nett_cron_secret');
--   3. select nett.schedule_jobs();   -- idempotent; also run by this migration

-- POSTs '{}' to one of the app's job routes. Returns the pg_net request id, or null when pg_net or
-- the secrets are missing. Paths are allow-listed: this is not a general HTTP client.
create or replace function nett.call_app(p_path text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  app_url text;
  secret text;
  request_id bigint;
begin
  if p_path is null or p_path not in ('/api/cron/tick', '/api/push/dispatch') then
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
-- pg_cron runs jobs as the role that scheduled them (postgres in hosted Supabase).
grant execute on function nett.call_app(text) to postgres;

-- New outbox rows: ask the dispatcher to run now (the 5-minute sweep is the fallback). Statement
-- level: one request per insert statement. Errors are swallowed: a push is never worth failing the
-- transaction that recorded the money.
create or replace function nett.notifications_dispatch_trg() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform nett.call_app('/api/push/dispatch');
  exception when others then
    raise warning 'nett: push dispatch request not queued (%)', sqlstate;
  end;
  return null;
end $$;
revoke all on function nett.notifications_dispatch_trg() from public, anon, authenticated;

drop trigger if exists notifications_dispatch on nett.notifications;
create trigger notifications_dispatch after insert on nett.notifications
  for each statement execute function nett.notifications_dispatch_trg();

-- Hourly tick (at :07, clear of the hour boundary) and a 5-minute push sweep. cron.schedule with
-- an existing job name updates that job, so this is idempotent.
create or replace function nett.schedule_jobs() returns text
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron')
     or not exists (select 1 from pg_extension where extname = 'pg_net') then
    return 'skipped: pg_cron and pg_net are not both installed';
  end if;
  execute $c$select cron.schedule('nett-tick', '7 * * * *', $j$select nett.call_app('/api/cron/tick')$j$)$c$;
  execute $c$select cron.schedule('nett-push-sweep', '*/5 * * * *', $j$select nett.call_app('/api/push/dispatch')$j$)$c$;
  return 'scheduled: nett-tick hourly at :07, nett-push-sweep every 5 minutes';
end $$;
revoke all on function nett.schedule_jobs() from public, anon, authenticated;
grant execute on function nett.schedule_jobs() to postgres;

select nett.schedule_jobs();
