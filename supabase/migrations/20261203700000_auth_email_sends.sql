-- Sign-in emails nett asked Supabase Auth to send (email-code sign-in, docs/DECISIONS.md).
--
-- The built-in mailer's limit (rate_limit_email_sent, per hour) is project-wide, so the log holds
-- no email address and no user id: only when. When Supabase answers "email rate limit exceeded",
-- the sign-in screen says when to try again: the oldest send in the last hour + 1 hour, which is
-- never earlier than the truth for a sliding window or a token bucket.
--
-- Written before anyone is signed in, by the runtime role nett_app (D-021) through the two
-- security-definer functions below (packages/server/src/system.ts). RLS is on and forced with no
-- policies and no role has table privileges, so no user can read or write the log. The RLS suite
-- lists it as a system table (packages/server/test/db/rls/probes.ts).

create table nett.auth_email_sends (
  id uuid primary key default gen_random_uuid(),
  sent_at timestamptz not null default now()
);
create index auth_email_sends_sent_at_idx on nett.auth_email_sends (sent_at);
alter table nett.auth_email_sends enable row level security;
alter table nett.auth_email_sends force row level security;
revoke all on nett.auth_email_sends from public, anon, authenticated;

-- nett_app is created by 20261202400000_runtime_role.sql; create it the same idempotent way so the
-- grants below apply on any database.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nett_app') then
    create role nett_app nologin noinherit;
  end if;
end $$;

-- One send at p_at; rows older than a day are pruned in the same call.
create or replace function nett.record_auth_email_send(p_at timestamptz)
returns void
language sql security definer set search_path = '' as $$
  insert into nett.auth_email_sends (sent_at) values (p_at);
  delete from nett.auth_email_sends where sent_at < p_at - interval '1 day';
$$;

-- The oldest send after p_since (null when there is none).
create or replace function nett.oldest_auth_email_send(p_since timestamptz)
returns timestamptz
language sql stable security definer set search_path = '' as $$
  select min(sent_at) from nett.auth_email_sends where sent_at > p_since;
$$;

revoke all on function nett.record_auth_email_send(timestamptz) from public, anon, authenticated;
revoke all on function nett.oldest_auth_email_send(timestamptz) from public, anon, authenticated;
grant execute on function nett.record_auth_email_send(timestamptz) to nett_app, service_role;
grant execute on function nett.oldest_auth_email_send(timestamptz) to nett_app, service_role;
