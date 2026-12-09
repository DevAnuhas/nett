-- Billing (docs/billing.md, D-152..D-155): who may use Nett, as RevenueCat last told the server.
--
-- nett.entitlements: one row per owner and entitlement (today only `nett`). A person reads their
-- own rows; nobody writes them through the app role. The only writers are the security-definer
-- functions below, which the runtime role nett_app (D-021) calls on the system path
-- (packages/server/src/system.ts) after reading RevenueCat. A row is replaced as a whole on every
-- read, never merged from a webhook's fields (D-152).
--
-- nett.billing_events: one row per authenticated webhook event id, so a retried delivery is
-- answered without doing the work twice. No payload, price, country or store transaction id.
-- Refused calls and RevenueCat's test events are never stored. Pruned after 90 days.
--
-- nett.billing_daily: per-day counters the admin panel reads (docs/admin.md): RevenueCat read
-- errors, trials started and trials converted. Counts only, no person.
--
-- nett.admin_billing_snapshot(): the Subscriptions page's aggregates, admins only, never an id.
--
-- Start over keeps the entitlement (a subscription is not workspace data): nett.workspace_kept_tables()
-- is redefined at the end to list it, so nett.wipe_owner_rows leaves it. Account deletion cascades it.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nett_app') then
    create role nett_app nologin noinherit;
  end if;
end $$;

create table nett.entitlements (
  owner_id uuid not null references auth.users (id) on delete cascade,
  entitlement text not null check (entitlement = 'nett'),
  active boolean not null,
  period_type text not null check (period_type in ('trial', 'intro', 'normal', 'prepaid')),
  store text not null check (store in ('app_store', 'play_store', 'promotional', 'other')),
  environment text not null check (environment in ('production', 'sandbox')),
  product_id text check (product_id is null or (length(product_id) between 1 and 255 and product_id !~ '[[:cntrl:]]')),
  expires_at timestamptz,
  will_renew boolean not null,
  billing_issue_at timestamptz,
  refreshed_at timestamptz not null,
  primary key (owner_id, entitlement)
);
-- The hourly jobs' missed-renewal scan (billing_missed_renewals).
create index entitlements_missed_renewal_idx on nett.entitlements (expires_at)
  where active and will_renew;

alter table nett.entitlements enable row level security;
alter table nett.entitlements force row level security;
revoke all on nett.entitlements from public, anon, authenticated, service_role;
grant select on nett.entitlements to authenticated;
create policy entitlements_select_own on nett.entitlements
  for select to authenticated using (owner_id = auth.uid());

create table nett.billing_events (
  event_id text primary key check (event_id ~ '^[A-Za-z0-9_.:-]{1,128}$'),
  type text not null check (type ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  environment text not null check (environment in ('production', 'sandbox', 'unknown')),
  received_at timestamptz not null,
  -- When the delivery now working on it started; a takeover moves it (billing_event_begin).
  claimed_at timestamptz not null,
  state text not null check (state in ('processing', 'applied', 'ignored')),
  reason text check (reason is null or reason in ('not_a_person', 'demo')),
  finished_at timestamptz,
  constraint billing_events_reason check ((state = 'ignored') = (reason is not null)),
  constraint billing_events_finished check ((state = 'processing') = (finished_at is null))
);
create index billing_events_received_at_idx on nett.billing_events (received_at);
alter table nett.billing_events enable row level security;
alter table nett.billing_events force row level security;
revoke all on nett.billing_events from public, anon, authenticated, service_role;

create table nett.billing_daily (
  day date primary key,
  read_errors integer not null default 0 check (read_errors >= 0),
  trials_started integer not null default 0 check (trials_started >= 0),
  trials_converted integer not null default 0 check (trials_converted >= 0)
);
alter table nett.billing_daily enable row level security;
alter table nett.billing_daily force row level security;
revoke all on nett.billing_daily from public, anon, authenticated, service_role;

-- Days are Colombo days, as the AI's spend (Nett launches in Sri Lanka only, D-175).
create function nett.billing_day(p_at timestamptz) returns date
language sql immutable set search_path = '' as $$
  select (p_at at time zone 'Asia/Colombo')::date
$$;

create function nett.billing_count(p_at timestamptz, p_counter text) returns void
language plpgsql set search_path = '' as $$
begin
  if p_counter not in ('read_errors', 'trials_started', 'trials_converted') then
    raise exception 'nett.billing_count: unknown counter' using errcode = '22023';
  end if;
  execute format(
    'insert into nett.billing_daily as d (day, %1$I) values ($1, 1)
     on conflict (day) do update set %1$I = d.%1$I + 1', p_counter)
  using nett.billing_day(p_at);
end $$;

-- RevenueCat could not be read (the webhook's step 6, a refresh, an hourly re-read). Counts only.
create function nett.billing_record_read_error(p_at timestamptz) returns void
language sql security definer set search_path = '' as $$
  select nett.billing_count(p_at, 'read_errors')
$$;

-- Of these ids, the ones an auth user has, each with whether it is the demo workspace (the webhook's
-- step 4). At most 20 ids per call: an event names a handful.
create function nett.billing_subjects(p_ids uuid[])
returns table (owner_id uuid, is_demo boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(cardinality(p_ids), 0) > 20 then
    raise exception 'nett.billing_subjects: at most 20 ids' using errcode = '22023';
  end if;
  return query
    select u.id, coalesce(p.is_demo, false)
    from auth.users u left join nett.profiles p on p.owner_id = u.id
    where u.id = any(p_ids);
end $$;

-- Starts work on a webhook event, once per event id (docs/billing.md §5 step 3):
--   'new'       the event was not seen, or an earlier delivery died while processing it (claimed
--               more than two minutes ago) and this one takes it over;
--   'duplicate' it was applied or ignored already: answer from the row, store nothing new;
--   'busy'      another delivery is still working on it: answer 503 so RevenueCat retries later.
create function nett.billing_event_begin(p_event_id text, p_type text, p_environment text, p_now timestamptz)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_event nett.billing_events;
begin
  for attempt in 1..2 loop
    insert into nett.billing_events (event_id, type, environment, received_at, claimed_at, state)
    values (p_event_id, p_type, p_environment, p_now, p_now, 'processing')
    on conflict (event_id) do nothing;
    if found then
      return 'new';
    end if;
    select * into v_event from nett.billing_events where event_id = p_event_id for update;
    if found then
      if v_event.state <> 'processing' then
        return 'duplicate';
      end if;
      if v_event.claimed_at > p_now - interval '2 minutes' then
        return 'busy';
      end if;
      update nett.billing_events set claimed_at = p_now where event_id = p_event_id;
      return 'new';
    end if;
    -- The row went between the insert and the read (its delivery forgot it): try once more.
  end loop;
  raise exception 'nett.billing_event_begin: event % kept changing', p_event_id using errcode = '40001';
end $$;

-- Finishes an event as applied or ignored (with a reason). False when it is no longer processing,
-- or, with p_claimed_at, no longer this delivery's (another took it over): nothing changes then.
create function nett.billing_event_finish(
  p_event_id text, p_state text, p_reason text, p_now timestamptz, p_claimed_at timestamptz default null
)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_state not in ('applied', 'ignored') then
    raise exception 'nett.billing_event_finish: state must be applied or ignored' using errcode = '22023';
  end if;
  update nett.billing_events set state = p_state, reason = p_reason, finished_at = p_now
  where event_id = p_event_id and state = 'processing'
    and (p_claimed_at is null or claimed_at = p_claimed_at);
  return found;
end $$;

-- Forgets an event still processing (RevenueCat could not be read): its retry does the work again.
-- With p_claimed_at, only while it is still this delivery's: a takeover's claim is never forgotten.
create function nett.billing_event_forget(p_event_id text, p_claimed_at timestamptz default null)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from nett.billing_events
  where event_id = p_event_id and state = 'processing'
    and (p_claimed_at is null or claimed_at = p_claimed_at);
  return found;
end $$;

-- The owner checks every writer makes: an auth user that is not the demo workspace.
create function nett.billing_assert_owner(p_owner uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not exists (select 1 from auth.users u where u.id = p_owner) then
    raise exception 'nett.billing: no such owner' using errcode = '23503';
  end if;
  if exists (select 1 from nett.profiles p where p.owner_id = p_owner and p.is_demo) then
    raise exception 'nett.billing: the demo workspace has no subscription' using errcode = '42501';
  end if;
end $$;

-- Replaces the owner's `nett` row as a whole from what RevenueCat answered. `p_refreshed_at` is when
-- that read started: a read older than the stored row's is dropped (false), so a slow read never
-- overwrites a newer one, whichever writer (webhook, refresh, hourly job) finishes last. Two first
-- writes at once are fenced the same way by the guarded `on conflict … where`. `p_billing_issue`
-- keeps the time Nett first saw the issue while it lasts (RevenueCat's v2 subscription has no
-- timestamp for it). Refuses an owner that does not exist (23503) and the demo workspace (42501).
-- Returns whether the row changed (refreshed_at aside). Counts a trial started (the row becomes a
-- live trial) or converted (a live trial becomes a live paid period) for the admin panel.
create function nett.billing_replace_entitlement(
  p_owner uuid,
  p_active boolean,
  p_period_type text,
  p_store text,
  p_environment text,
  p_product_id text,
  p_expires_at timestamptz,
  p_will_renew boolean,
  p_billing_issue boolean,
  p_refreshed_at timestamptz
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_old nett.entitlements;
  v_new nett.entitlements;
  v_old_trial boolean;
  v_new_trial boolean;
begin
  perform nett.billing_assert_owner(p_owner);
  select * into v_old from nett.entitlements
  where owner_id = p_owner and entitlement = 'nett' for update;
  if found and v_old.refreshed_at > p_refreshed_at then
    return false;
  end if;
  insert into nett.entitlements as e (
    owner_id, entitlement, active, period_type, store, environment, product_id, expires_at,
    will_renew, billing_issue_at, refreshed_at
  ) values (
    p_owner, 'nett', p_active, p_period_type, p_store, p_environment, p_product_id, p_expires_at,
    p_will_renew,
    case when p_billing_issue then coalesce(v_old.billing_issue_at, p_refreshed_at) end,
    p_refreshed_at
  )
  on conflict (owner_id, entitlement) do update set
    active = excluded.active, period_type = excluded.period_type, store = excluded.store,
    environment = excluded.environment, product_id = excluded.product_id,
    expires_at = excluded.expires_at, will_renew = excluded.will_renew,
    billing_issue_at = excluded.billing_issue_at, refreshed_at = excluded.refreshed_at
  where e.refreshed_at <= excluded.refreshed_at
  returning * into v_new;
  if not found then
    -- A newer read was written between our check and our insert (two first writes at once).
    return false;
  end if;

  v_old_trial := v_old.owner_id is not null and v_old.active and v_old.period_type = 'trial';
  v_new_trial := v_new.active and v_new.period_type = 'trial';
  if v_new_trial and not v_old_trial then
    perform nett.billing_count(p_refreshed_at, 'trials_started');
  elsif v_old_trial and v_new.active and v_new.period_type <> 'trial' then
    perform nett.billing_count(p_refreshed_at, 'trials_converted');
  end if;

  return v_old.owner_id is null
    or (v_old.active, v_old.period_type, v_old.store, v_old.environment, v_old.product_id,
        v_old.expires_at, v_old.will_renew, v_old.billing_issue_at)
       is distinct from
       (v_new.active, v_new.period_type, v_new.store, v_new.environment, v_new.product_id,
        v_new.expires_at, v_new.will_renew, v_new.billing_issue_at);
end $$;

-- RevenueCat knows no `nett` entitlement for the owner (no customer, or none of its subscriptions
-- carries it, e.g. after a TRANSFER away): a row they have becomes inactive (lapsed), keeping its
-- store, product and expiry for support; without a row nothing is written (none). A read older
-- than the stored row's is dropped, as in billing_replace_entitlement. Same refusals. Returns
-- whether the row changed.
create function nett.billing_entitlement_absent(p_owner uuid, p_refreshed_at timestamptz)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_old nett.entitlements;
begin
  perform nett.billing_assert_owner(p_owner);
  select * into v_old from nett.entitlements
  where owner_id = p_owner and entitlement = 'nett' for update;
  if not found or v_old.refreshed_at > p_refreshed_at then
    return false;
  end if;
  update nett.entitlements
  set active = false, will_renew = false, billing_issue_at = null, refreshed_at = p_refreshed_at
  where owner_id = p_owner and entitlement = 'nett';
  return v_old.active or v_old.will_renew or v_old.billing_issue_at is not null;
end $$;

-- Rows that say active and renewing but whose expiry has passed (a renewal the webhook missed), not
-- read in the last 15 minutes (a webhook or the app's refresh just did), oldest expiry first. The
-- hourly jobs read RevenueCat again for each.
create function nett.billing_missed_renewals(p_now timestamptz, p_limit integer)
returns setof uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'nett.billing_missed_renewals: limit must be 1 to 1000' using errcode = '22023';
  end if;
  return query
    select e.owner_id from nett.entitlements e
    where e.active and e.will_renew and e.expires_at <= p_now
      and e.refreshed_at <= p_now - interval '15 minutes'
    order by e.expires_at, e.owner_id
    limit p_limit;
end $$;

-- Deletes webhook events and daily counters from before p_before (the hourly jobs pass 90 days ago).
-- Returns how many events went.
create function nett.billing_prune(p_before timestamptz) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_events integer;
begin
  delete from nett.billing_events where received_at < p_before;
  get diagnostics v_events = row_count;
  delete from nett.billing_daily where day < nett.billing_day(p_before);
  return v_events;
end $$;

-- A row's state (docs/billing.md §4) for the panel's counts: @nett/core billing.ts accessFrom's rule
-- for a person who is not the demo, in SQL. A DB test holds the two together row by row.
create function nett.billing_state(
  p_active boolean, p_period_type text, p_expires_at timestamptz, p_billing_issue_at timestamptz,
  p_now timestamptz
) returns text
language sql immutable set search_path = '' as $$
  select case
    when not (p_active and (p_expires_at is null or p_expires_at > p_now)) then 'lapsed'
    when p_billing_issue_at is not null then 'grace'
    when p_period_type = 'trial' then 'trial'
    else 'active'
  end
$$;

-- A count about people, for the panel: under 5 is null ("fewer than 5", docs/admin.md §2.3).
create function nett.billing_small(p_count bigint) returns integer
language sql immutable set search_path = '' as $$
  select case when p_count < 5 then null else p_count::integer end
$$;

-- The Subscriptions page (docs/admin.md §3): aggregates only, never an id, admins only.
--   people:        every state x environment cell (none has no environment), under 5 as null;
--   people_total:  the sum, rounded to the nearest 5 when any cell is hidden;
--   trials:        the last 30 days, started and converted per day, under 5 as null;
--   events:        webhook events of the last 30 days by day, type, state and reason (exact: they
--                  are about RevenueCat, not a person);
--   last_event_at: when the newest webhook event arrived (null: none kept);
--   read_errors:   RevenueCat read failures per day for 30 days (exact);
--   customer_deletions: the RevenueCat customers deleted accounts left, waiting (never tried or
--                  skipped while the user still existed), retrying after a failure, and given up
--                  after 7 days (exact: a queue's depth, no person in it).
create function nett.admin_billing_snapshot()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_now timestamptz := now();
  v_today date := nett.billing_day(now());
  v_result jsonb;
begin
  if not nett.is_admin() then
    raise exception 'administrator required' using errcode = '42501';
  end if;
  with states as (
    select e.environment, nett.billing_state(e.active, e.period_type, e.expires_at, e.billing_issue_at, v_now) as state
    from nett.entitlements e join nett.profiles p on p.owner_id = e.owner_id
    where e.entitlement = 'nett' and not p.is_demo
    union all
    select null, 'none' from nett.profiles p
    where not p.is_demo and not exists (select 1 from nett.entitlements e where e.owner_id = p.owner_id)
  ), grid (ord, state, environment) as (
    values (1, 'trial', 'production'), (2, 'active', 'production'), (3, 'grace', 'production'),
           (4, 'lapsed', 'production'), (5, 'trial', 'sandbox'), (6, 'active', 'sandbox'),
           (7, 'grace', 'sandbox'), (8, 'lapsed', 'sandbox'), (9, 'none', null)
  ), cells as (
    select g.ord, g.state, g.environment,
      (select count(*) from states s where s.state = g.state and s.environment is not distinct from g.environment) as n
    from grid g
  ), days as (
    select (v_today - i) as day from generate_series(0, 29) as i
  ), trials as (
    select d.day, nett.billing_small(coalesce(b.trials_started, 0)) as started,
      nett.billing_small(coalesce(b.trials_converted, 0)) as converted
    from days d left join nett.billing_daily b on b.day = d.day
  ), events as (
    select nett.billing_day(received_at) as day, type, state, reason, count(*)::integer as count
    from nett.billing_events where nett.billing_day(received_at) > v_today - 30
    group by 1, 2, 3, 4
  ), errors as (
    select d.day, coalesce(b.read_errors, 0) as count
    from days d left join nett.billing_daily b on b.day = d.day
  )
  select jsonb_build_object(
    'people', (select jsonb_agg(jsonb_build_object(
        'state', c.state, 'environment', c.environment, 'count', nett.billing_small(c.n)) order by c.ord)
      from cells c),
    'people_total', (select case when bool_or(c.n < 5) then (round(sum(c.n) / 5.0) * 5)::integer
                                 else sum(c.n)::integer end from cells c),
    'trials', (select jsonb_agg(to_jsonb(t) order by t.day desc) from trials t),
    'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.day desc, e.type, e.state, e.reason)
      from events e), '[]'::jsonb),
    'last_event_at', (select max(received_at) from nett.billing_events),
    'read_errors', (select jsonb_agg(to_jsonb(r) order by r.day desc) from errors r),
    'customer_deletions', (select jsonb_build_object(
        'waiting', count(*) filter (where f.given_up_at is null and f.attempts = 0),
        'retrying', count(*) filter (where f.given_up_at is null and f.attempts > 0),
        'given_up', count(*) filter (where f.given_up_at is not null))
      from nett.deletion_followups f where f.kind = 'revenuecat_customer')
  ) into v_result;
  return v_result;
end $$;

revoke all on function nett.billing_day(timestamptz), nett.billing_count(timestamptz, text),
  nett.billing_record_read_error(timestamptz), nett.billing_subjects(uuid[]),
  nett.billing_event_begin(text, text, text, timestamptz),
  nett.billing_event_finish(text, text, text, timestamptz, timestamptz),
  nett.billing_event_forget(text, timestamptz),
  nett.billing_assert_owner(uuid),
  nett.billing_replace_entitlement(uuid, boolean, text, text, text, text, timestamptz, boolean, boolean, timestamptz),
  nett.billing_entitlement_absent(uuid, timestamptz), nett.billing_missed_renewals(timestamptz, integer),
  nett.billing_prune(timestamptz), nett.billing_small(bigint),
  nett.billing_state(boolean, text, timestamptz, timestamptz, timestamptz), nett.admin_billing_snapshot()
  from public, anon, authenticated;

grant execute on function nett.billing_record_read_error(timestamptz), nett.billing_subjects(uuid[]),
  nett.billing_event_begin(text, text, text, timestamptz),
  nett.billing_event_finish(text, text, text, timestamptz, timestamptz),
  nett.billing_event_forget(text, timestamptz),
  nett.billing_replace_entitlement(uuid, boolean, text, text, text, text, timestamptz, boolean, boolean, timestamptz),
  nett.billing_entitlement_absent(uuid, timestamptz), nett.billing_missed_renewals(timestamptz, integer),
  nett.billing_prune(timestamptz)
  to nett_app, service_role;

-- Admins call the snapshot as themselves (the web's admin route, through withUser), like the AI page.
grant execute on function nett.admin_billing_snapshot() to authenticated, service_role;

-- Start over keeps the subscription (20261204210000_app_api.sql's list, plus entitlements).
create or replace function nett.workspace_kept_tables() returns text[]
language sql immutable set search_path = '' as $$
  select array['profiles', 'devices', 'agent_tokens', 'oauth_grants', 'push_subscriptions',
               'audit_log', 'ingest_rate', 'apns_tokens', 'app_rate', 'entitlements']::text[]
$$;
