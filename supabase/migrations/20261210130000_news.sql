-- News (docs/email.md "Senders on nettsavings.com", D-158, D-176, D-188..D-191): who gets Nett's
-- news, the consent record, the footer's pending signups and the `news` function's daily budget.
--
-- nett.news_subscribers: one row per subscriber, either an account (owner_id) or an address that
-- signed up in the website's footer and has no confirmed account (email_hash: the SHA-256 of the
-- lowercase address). It holds the state now, Resend's contact id once the contact exists, and
-- what the hourly sync and the welcome email still owe. A footer subscriber's address is kept only
-- until Resend holds it; an account's address is never copied here (it is read from auth.users).
-- When an account's address is confirmed, a footer subscription for the same address joins the
-- account (nett.news_adopt_footer, from a trigger on auth.users), so one person is one record.
--
-- nett.news_consents: the consent record, append-only: every subscribe (where, which wording) and
-- every withdrawal (where, and why for Resend's). The latest row is the subscriber's state.
--
-- A person reads their own subscriber row and consent rows; nobody writes them through the app
-- role. The writers are the security-definer functions below: nett.news_record_my_consent for the
-- person themselves (onboarding's save, Settings), the rest on the system path (the `news` and
-- `jobs` functions, through packages/server/src/system.ts).
--
-- nett.news_pending: footer signups waiting for their confirmation (single-use token, stored as its
-- hash, 7 days). The address stays only until it is confirmed; the hashes count signups per
-- address and per IP an hour. Pruned once expired.
--
-- nett.news_daily: per-day counters (UTC days, as Resend's quota): the sends the daily cap counts
-- (confirmations, welcomes, tips), Resend's bounces and complaints, and footer signups that expired
-- unconfirmed. No address, no person.
--
-- nett.news_resend_events: the Resend webhook deliveries already applied (Svix ids), so a retry is
-- not counted twice. Pruned after 3 days.
--
-- Start over keeps the news record (consent is the person's choice, not workspace data). Account
-- deletion cascades it; deleting an account's subscriber row with a Resend contact queues a
-- `resend_contact` follow-up (`<owner id>:<contact id>`) in the same transaction (D-191).

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nett_app') then
    create role nett_app nologin noinherit;
  end if;
end $$;

create table nett.news_subscribers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid unique references auth.users (id) on delete cascade,
  email_hash text unique check (email_hash ~ '^[0-9a-f]{64}$'),
  -- A footer subscriber's address, only until Resend holds it and the welcome is done.
  email text check (
    email is null
    or (length(email) between 3 and 254 and email = lower(email) and email !~ '[[:space:][:cntrl:]]')
  ),
  state text not null check (state in ('subscribed', 'withdrawn')),
  -- When the state was set: the time of the latest consent row ('-infinity': never subscribed yet).
  state_at timestamptz not null,
  resend_contact_id text check (resend_contact_id is null or resend_contact_id ~ '^[A-Za-z0-9-]{1,64}$'),
  -- The SHA-256 of the address the contact was made with: an account whose address changed gets a new one.
  contact_email_hash text check (contact_email_hash is null or contact_email_hash ~ '^[0-9a-f]{64}$'),
  -- Every change Resend must hear about bumps revision; the sync records the revision it sent.
  revision bigint not null default 1 check (revision >= 1),
  synced_revision bigint not null default 0 check (synced_revision >= 0),
  -- Moved by every report of a push to Resend (finished, failed or stopped, news_finish_sync and
  -- news_fail_sync): a push that finds it moved since its claim reports after another one, so what
  -- Resend holds is unknown (D-188).
  sync_epoch bigint not null default 0,
  next_sync_at timestamptz not null,
  -- What Resend was last told: the state (so a routine sync never sends `unsubscribed` unless Nett's
  -- state changed since), and the properties' raw values (so a change to them is pushed).
  synced_state text check (synced_state is null or synced_state in ('subscribed', 'withdrawn')),
  synced_properties jsonb,
  -- When the hourly check last compared an account's properties with what Resend holds.
  properties_checked_at timestamptz,
  sync_attempts integer not null default 0 check (sync_attempts >= 0),
  sync_error text check (sync_error is null or sync_error ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  -- The welcome email, once, after the first subscribe from anywhere: due, sent, failed tries.
  welcome_due_at timestamptz,
  -- When the welcome was first due: retries move welcome_due_at, never this, so a welcome that keeps
  -- failing is given up 7 days after it, as every job gives up.
  welcome_first_due_at timestamptz,
  welcome_sent_at timestamptz,
  welcome_attempts integer not null default 0 check (welcome_attempts >= 0),
  created_at timestamptz not null,
  constraint news_subscribers_who check (num_nonnulls(owner_id, email_hash) = 1),
  constraint news_subscribers_email_footer_only check (email is null or owner_id is null),
  constraint news_subscribers_synced check (synced_revision <= revision)
);
create index news_subscribers_sync_due_idx on nett.news_subscribers (next_sync_at)
  where synced_revision < revision;
create index news_subscribers_welcome_due_idx on nett.news_subscribers (welcome_due_at)
  where welcome_due_at is not null and welcome_sent_at is null;
create index news_subscribers_contact_idx on nett.news_subscribers (resend_contact_id)
  where resend_contact_id is not null;

alter table nett.news_subscribers enable row level security;
alter table nett.news_subscribers force row level security;
revoke all on nett.news_subscribers from public, anon, authenticated, service_role;
grant select on nett.news_subscribers to authenticated;
create policy news_subscribers_select_own on nett.news_subscribers
  for select to authenticated using (owner_id = auth.uid());

create table nett.news_consents (
  id bigint generated always as identity primary key,
  subscriber_id uuid not null references nett.news_subscribers (id) on delete cascade,
  -- The subscriber's account, copied so a person reads their own record (null for a footer address).
  owner_id uuid references auth.users (id) on delete cascade,
  state text not null check (state in ('subscribed', 'withdrawn')),
  source text not null check (source in ('footer', 'onboarding', 'settings', 'unsubscribe_link', 'resend')),
  -- The version of the exact wording the person agreed to (subscribes; a Settings withdrawal may name it).
  consent_version text check (consent_version is null or consent_version ~ '^[a-z0-9][a-z0-9._-]{0,31}$'),
  -- Why Resend withdrew it.
  reason text check (reason is null or reason in ('unsubscribed', 'bounced', 'complained')),
  at timestamptz not null,
  constraint news_consents_subscribe check (
    state <> 'subscribed' or (source in ('footer', 'onboarding', 'settings') and consent_version is not null)
  ),
  constraint news_consents_withdraw check (
    state <> 'withdrawn' or source in ('onboarding', 'settings', 'unsubscribe_link', 'resend')
  ),
  constraint news_consents_reason check ((source = 'resend') = (reason is not null))
);
create index news_consents_subscriber_idx on nett.news_consents (subscriber_id, at desc, id desc);
create index news_consents_owner_idx on nett.news_consents (owner_id) where owner_id is not null;

alter table nett.news_consents enable row level security;
alter table nett.news_consents force row level security;
revoke all on nett.news_consents from public, anon, authenticated, service_role;
grant select on nett.news_consents to authenticated;
create policy news_consents_select_own on nett.news_consents
  for select to authenticated using (owner_id = auth.uid());

create table nett.news_pending (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  -- The address, only until it is confirmed.
  email text check (
    email is null
    or (length(email) between 3 and 254 and email = lower(email) and email !~ '[[:space:][:cntrl:]]')
  ),
  email_hash text not null check (email_hash ~ '^[0-9a-f]{64}$'),
  -- An HMAC of the sender's IP address (the `news` function's key), for the per-IP limit.
  ip_key text not null check (ip_key ~ '^[0-9a-f]{64}$'),
  consent_version text not null check (consent_version ~ '^[a-z0-9][a-z0-9._-]{0,31}$'),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  confirmed_at timestamptz,
  subscriber_id uuid references nett.news_subscribers (id) on delete set null,
  constraint news_pending_life check (expires_at > created_at),
  constraint news_pending_email check ((confirmed_at is null) = (email is not null))
);
create index news_pending_email_idx on nett.news_pending (email_hash, created_at);
create index news_pending_ip_idx on nett.news_pending (ip_key, created_at);
create index news_pending_expires_idx on nett.news_pending (expires_at);

alter table nett.news_pending enable row level security;
alter table nett.news_pending force row level security;
revoke all on nett.news_pending from public, anon, authenticated, service_role;

create table nett.news_daily (
  day date primary key,
  confirmations integer not null default 0 check (confirmations >= 0),
  welcomes integer not null default 0 check (welcomes >= 0),
  tips integer not null default 0 check (tips >= 0),
  bounces integer not null default 0 check (bounces >= 0),
  complaints integer not null default 0 check (complaints >= 0),
  -- Footer signups never confirmed, counted on their expiry day when the prune removes them.
  expired integer not null default 0 check (expired >= 0)
);
alter table nett.news_daily enable row level security;
alter table nett.news_daily force row level security;
revoke all on nett.news_daily from public, anon, authenticated, service_role;

create table nett.news_resend_events (
  id text primary key check (id ~ '^[A-Za-z0-9_.:-]{1,128}$'),
  received_at timestamptz not null
);
create index news_resend_events_received_idx on nett.news_resend_events (received_at);
alter table nett.news_resend_events enable row level security;
alter table nett.news_resend_events force row level security;
revoke all on nett.news_resend_events from public, anon, authenticated, service_role;

-- A `resend_contact` follow-up names the account and the contact, `<owner id>:<contact id>` (the
-- owner id lowercase, as the database writes it), so the hourly job can confirm the account is gone
-- before it deletes the contact (D-180, D-191). Any other subject could never be acted on.
alter table nett.deletion_followups add constraint deletion_followups_resend_contact check (
  kind <> 'resend_contact'
  or subject ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[A-Za-z0-9-]{1,64}$'
);

-- ---------------------------------------------------------------------------------------------
-- Rules, mirrored from @nett/core news.ts (a DB test holds each pair together, case by case).

-- The SHA-256 of an address as @nett/core news.ts emailHash makes it: lowercase, hex.
create function nett.news_email_hash(p_email text) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(lower(p_email), 'UTF8')), 'hex')
$$;

-- Whether a change to a subscriber's consent applies (consentChangeApplies): something to change,
-- and nothing newer already said; a withdrawal at the same instant as a subscribe wins.
create function nett.news_change_applies(
  p_current text, p_current_at timestamptz, p_new text, p_new_at timestamptz
) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_new = p_current then false
    when p_new_at < p_current_at then false
    when p_new_at = p_current_at then p_new = 'withdrawn'
    else true
  end
$$;

-- The UTC day Resend's daily quota counts a send in.
create function nett.news_day(p_at timestamptz) returns date
language sql immutable set search_path = '' as $$
  select (p_at at time zone 'UTC')::date
$$;

-- ---------------------------------------------------------------------------------------------
-- The daily budget.

-- Reserves one send of `p_kind` against the day's cap (confirmations, welcomes and tips together):
-- true when it fits. Atomic: two callers at the cap's edge cannot both pass.
create function nett.news_reserve_send(p_kind text, p_at timestamptz, p_cap integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_day date := nett.news_day(p_at);
  v_reserved integer;
begin
  if p_kind not in ('confirmations', 'welcomes', 'tips') then
    raise exception 'nett.news_reserve_send: unknown kind' using errcode = '22023';
  end if;
  if p_cap is null or p_cap < 0 then
    raise exception 'nett.news_reserve_send: the cap must be 0 or more' using errcode = '22023';
  end if;
  insert into nett.news_daily (day) values (v_day) on conflict (day) do nothing;
  -- EXECUTE leaves FOUND alone: the row count says whether the update fit under the cap.
  execute format(
    'update nett.news_daily set %1$I = %1$I + 1
     where day = $1 and confirmations + welcomes + tips < $2', p_kind)
  using v_day, p_cap;
  get diagnostics v_reserved = row_count;
  return v_reserved = 1;
end $$;

-- Gives a reservation back (Resend refused the send, so it never counted).
create function nett.news_release_send(p_kind text, p_at timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_kind not in ('confirmations', 'welcomes', 'tips') then
    raise exception 'nett.news_release_send: unknown kind' using errcode = '22023';
  end if;
  execute format('update nett.news_daily set %1$I = %1$I - 1 where day = $1 and %1$I > 0', p_kind)
  using nett.news_day(p_at);
end $$;

-- Sends counted today (UTC), and the counters the webhook keeps: for the cap check and the panel.
create function nett.news_sent_on(p_at timestamptz) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce((select confirmations + welcomes + tips from nett.news_daily
                   where day = nett.news_day(p_at)), 0)
$$;

create function nett.news_count_event(p_kind text, p_at timestamptz) returns void
language plpgsql set search_path = '' as $$
begin
  if p_kind not in ('bounces', 'complaints') then
    raise exception 'nett.news_count_event: unknown kind' using errcode = '22023';
  end if;
  execute format(
    'insert into nett.news_daily as d (day, %1$I) values ($1, 1)
     on conflict (day) do update set %1$I = d.%1$I + 1', p_kind)
  using nett.news_day(p_at);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Subscribers and the consent record.

-- A new subscriber, never subscribed yet: the caller records its first consent in the same
-- transaction.
create function nett.news_new_subscriber(p_owner uuid, p_email_hash text, p_email text, p_now timestamptz)
returns uuid
language sql security definer set search_path = '' as $$
  insert into nett.news_subscribers (owner_id, email_hash, email, state, state_at, next_sync_at, created_at)
  values (p_owner, p_email_hash, p_email, 'withdrawn', '-infinity', p_now, p_now)
  returning id
$$;

-- Records one consent change for a subscriber (locked here): a consent row and the subscriber's
-- new state, when nett.news_change_applies says it applies. `p_reaffirm`: a subscribe that changes
-- nothing is still recorded (a confirmed footer signup is an act of consent with its own wording).
-- A change Resend must hear about bumps the revision and makes the sync due at once. A subscribe
-- makes the welcome due, once ever (D-189 as amended); a withdrawal cancels a welcome not yet sent
-- and drops a footer address (Resend's contact, if any, is reached by its id).
-- Returns whether the state changed.
create function nett.news_record(
  p_subscriber uuid, p_state text, p_source text, p_version text, p_reason text, p_at timestamptz,
  p_reaffirm boolean
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_sub nett.news_subscribers;
  v_changes boolean;
begin
  select * into v_sub from nett.news_subscribers where id = p_subscriber for update;
  if not found then
    raise exception 'nett.news_record: no such subscriber' using errcode = '23503';
  end if;
  v_changes := nett.news_change_applies(v_sub.state, v_sub.state_at, p_state, p_at);
  if not v_changes and not (p_reaffirm and p_state = 'subscribed' and v_sub.state = 'subscribed') then
    return false;
  end if;
  insert into nett.news_consents (subscriber_id, owner_id, state, source, consent_version, reason, at)
  values (p_subscriber, v_sub.owner_id, p_state, p_source, p_version, p_reason, p_at);
  if not v_changes then
    return false;
  end if;
  update nett.news_subscribers set
    state = p_state,
    state_at = p_at,
    revision = revision + 1,
    next_sync_at = p_at,
    sync_attempts = 0,
    sync_error = null,
    welcome_due_at = case when p_state = 'withdrawn' then null
                          when welcome_sent_at is null then coalesce(welcome_due_at, p_at)
                          else welcome_due_at end,
    welcome_first_due_at = case when p_state = 'subscribed' and welcome_sent_at is null and welcome_due_at is null
                                then p_at else welcome_first_due_at end,
    email = case when p_state = 'withdrawn' then null else email end
  where id = p_subscriber;
  return true;
end $$;

-- A footer subscription for the account's confirmed address joins the account (D-188): the footer
-- row becomes the account's, or, when the account already has one, its consent rows move to it, the
-- later state wins (a withdrawal on a tie) and the footer row goes, its welcome with it: sent by
-- either row means sent, else due at the earlier of the two, so a person is welcomed exactly once.
-- Serialized with the footer's confirmation by locks on the owner, then the address's hash (the one
-- order every path takes); the two rows are then locked in id order, as every path that locks
-- more than one subscriber row takes them.
--
-- Two different contacts: the account's was made for an older address (Resend keeps one contact per
-- address, and the footer's is for the account's address now). The account keeps its contact and
-- that contact's address hash, so the next sync sees the address change and replaces it: the
-- contact for the address now (the footer's, found by its address) is kept and the old one deleted
-- at Resend. Neither is left subscribed alone. Returns whether a footer row was found.
create function nett.news_adopt_footer(p_owner uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
  v_hash text;
  v_footer nett.news_subscribers;
  v_account nett.news_subscribers;
  v_state text;
  v_sent timestamptz;
begin
  select lower(u.email) into v_email from auth.users u
  where u.id = p_owner and u.email_confirmed_at is not null and u.email is not null;
  if v_email is null then
    return false;
  end if;
  v_hash := nett.news_email_hash(v_email);
  -- One lock order everywhere: the owner first, then the address (no 40P01 between paths).
  perform pg_advisory_xact_lock(hashtextextended('nett.news.owner:' || p_owner::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('nett.news:' || v_hash, 0));
  perform 1 from nett.news_subscribers where email_hash = v_hash or owner_id = p_owner order by id for update;
  select * into v_footer from nett.news_subscribers where email_hash = v_hash;
  if not found then
    return false;
  end if;
  select * into v_account from nett.news_subscribers where owner_id = p_owner;
  if not found then
    update nett.news_subscribers set
      owner_id = p_owner, email_hash = null, email = null,
      revision = revision + 1, next_sync_at = least(next_sync_at, now()), sync_attempts = 0, sync_error = null
    where id = v_footer.id;
    update nett.news_consents set owner_id = p_owner where subscriber_id = v_footer.id;
    return true;
  end if;
  v_state := case when nett.news_change_applies(v_account.state, v_account.state_at, v_footer.state, v_footer.state_at)
                 then v_footer.state else v_account.state end;
  v_sent := least(v_account.welcome_sent_at, v_footer.welcome_sent_at);
  update nett.news_consents set subscriber_id = v_account.id, owner_id = p_owner
  where subscriber_id = v_footer.id;
  delete from nett.news_subscribers where id = v_footer.id;
  update nett.news_subscribers set
    state = v_state,
    state_at = greatest(state_at, v_footer.state_at),
    welcome_sent_at = v_sent,
    welcome_due_at = case when v_sent is not null or v_state = 'withdrawn' then null
                          else least(welcome_due_at, v_footer.welcome_due_at) end,
    welcome_first_due_at = case when v_sent is not null then welcome_first_due_at
                                else least(welcome_first_due_at, v_footer.welcome_first_due_at) end,
    welcome_attempts = greatest(welcome_attempts, v_footer.welcome_attempts),
    resend_contact_id = coalesce(resend_contact_id, v_footer.resend_contact_id),
    contact_email_hash = case when resend_contact_id is null then v_footer.contact_email_hash
                              else contact_email_hash end,
    revision = revision + 1, next_sync_at = least(next_sync_at, now()), sync_attempts = 0, sync_error = null
  where id = v_account.id;
  return true;
end $$;

-- When an account's address is confirmed (or changes), a footer subscription for it joins the
-- account, and an address change makes the account's contact due for the sync. Never stops a
-- sign-in: a failure here is a warning, and the footer row stays until the next change.
create function nett.news_on_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin
    if tg_op = 'UPDATE' then
      if old.email is distinct from new.email then
        update nett.news_subscribers set revision = revision + 1, next_sync_at = least(next_sync_at, now())
        where owner_id = new.id;
      end if;
    end if;
    if new.email_confirmed_at is not null then
      perform nett.news_adopt_footer(new.id);
    end if;
  exception when others then
    raise warning 'nett.news_on_auth_user: %', sqlstate;
  end;
  return new;
end $$;
-- The conditions read email_confirmed_at through to_jsonb: the bare Postgres image CI applies the
-- migrations to has an older auth.users without it (GoTrue adds it; the DB tests' fixtures too).
create trigger nett_news_on_auth_user_created after insert on auth.users
  for each row when ((to_jsonb(new) ->> 'email_confirmed_at') is not null)
  execute function nett.news_on_auth_user();
create trigger nett_news_on_auth_user_updated after update on auth.users
  for each row when (old.email is distinct from new.email
                     or (to_jsonb(old) -> 'email_confirmed_at') is distinct from (to_jsonb(new) -> 'email_confirmed_at'))
  execute function nett.news_on_auth_user();

-- An account's subscriber row with a Resend contact going (the account is being deleted: nothing
-- else deletes one) queues the contact's deletion in the same transaction (D-191).
create function nett.news_on_subscriber_deleted() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform nett.queue_deletion_followup('resend_contact', old.owner_id::text || ':' || old.resend_contact_id, now());
  return old;
end $$;
create trigger nett_news_subscriber_deleted after delete on nett.news_subscribers
  for each row when (old.owner_id is not null and old.resend_contact_id is not null)
  execute function nett.news_on_subscriber_deleted();

-- The person's own choice (onboarding's save, Settings), as the signed-in owner (auth.uid()):
--   'recorded'          the consent row was written (and the state changed, or it is a subscribe);
--   'unchanged'         the state already was that; nothing written;
--   'email_unconfirmed' an opt-in for an account whose address is not confirmed: nothing written;
--   'demo'              an opt-in from the demo workspace: nothing written.
-- A withdrawal is always accepted. A first subscribe makes the welcome email due (news_record).
-- Returns the outcome and the state afterwards (null: never subscribed).
create function nett.news_record_my_consent(
  p_opt_in boolean, p_source text, p_version text, p_at timestamptz
) returns table (outcome text, state text)
language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
  v_id uuid;
  v_changed boolean;
begin
  if v_owner is null then
    raise exception 'nett.news_record_my_consent: no signed-in owner' using errcode = '42501';
  end if;
  if p_opt_in is null or p_source is null or p_source not in ('onboarding', 'settings') or p_at is null then
    raise exception 'nett.news_record_my_consent: invalid input' using errcode = '22023';
  end if;
  if p_opt_in and (p_version is null or p_version !~ '^[a-z0-9][a-z0-9._-]{0,31}$') then
    raise exception 'nett.news_record_my_consent: a consent version is required' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('nett.news.owner:' || v_owner::text, 0));
  if p_opt_in then
    if exists (select 1 from nett.profiles p where p.owner_id = v_owner and p.is_demo) then
      return query select 'demo'::text, (select s.state from nett.news_subscribers s where s.owner_id = v_owner);
      return;
    end if;
    if not exists (select 1 from auth.users u
                   where u.id = v_owner and u.email is not null and u.email_confirmed_at is not null) then
      return query select 'email_unconfirmed'::text, (select s.state from nett.news_subscribers s where s.owner_id = v_owner);
      return;
    end if;
  end if;
  -- A footer subscription for the account's confirmed address joins it first, for an opt-in and a
  -- withdrawal alike, so a withdrawal never leaves a subscribed footer row behind.
  perform nett.news_adopt_footer(v_owner);
  select s.id into v_id from nett.news_subscribers s where s.owner_id = v_owner;
  if v_id is null then
    if not p_opt_in then
      return query select 'unchanged'::text, null::text;
      return;
    end if;
    v_id := nett.news_new_subscriber(v_owner, null, null, p_at);
  end if;
  v_changed := nett.news_record(v_id, case when p_opt_in then 'subscribed' else 'withdrawn' end,
                                p_source, p_version, null, p_at, false);
  return query select case when v_changed then 'recorded' else 'unchanged' end,
                      (select s.state from nett.news_subscribers s where s.id = v_id);
end $$;

-- ---------------------------------------------------------------------------------------------
-- The footer: a signup, its confirmation, and the one-click unsubscribe.

-- Starts a footer signup (D-189), in this order, under locks on the address's and the IP's keys:
--   'ip_limited' this IP started p_per_ip signups in the last hour: nothing stored, no send;
--   'quiet'      this address got p_per_address in the last hour: nothing stored, no send, and the
--                person is told the same as for a send;
--   'over_cap'   the day's cap is reached: nothing stored, no send;
--   'send'       a pending row is stored and one confirmation send reserved: send it now.
-- Mirrors @nett/core news.ts signupDecision.
create function nett.news_begin_signup(
  p_email text, p_email_hash text, p_ip_key text, p_token_hash text, p_version text,
  p_now timestamptz, p_expires_at timestamptz, p_cap integer, p_per_address integer, p_per_ip integer
) returns table (outcome text, pending_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if nett.news_email_hash(p_email) <> p_email_hash then
    raise exception 'nett.news_begin_signup: the hash is not the address''s' using errcode = '22023';
  end if;
  -- The IP's lock, then the address's: no owner is involved, and no other path takes an IP's lock.
  perform pg_advisory_xact_lock(hashtextextended('nett.news.ip:' || p_ip_key, 0));
  perform pg_advisory_xact_lock(hashtextextended('nett.news:' || p_email_hash, 0));
  if (select count(*) from nett.news_pending
      where ip_key = p_ip_key and created_at > p_now - interval '1 hour') >= p_per_ip then
    return query select 'ip_limited'::text, null::uuid;
    return;
  end if;
  if (select count(*) from nett.news_pending
      where email_hash = p_email_hash and created_at > p_now - interval '1 hour') >= p_per_address then
    return query select 'quiet'::text, null::uuid;
    return;
  end if;
  if not nett.news_reserve_send('confirmations', p_now, p_cap) then
    return query select 'over_cap'::text, null::uuid;
    return;
  end if;
  insert into nett.news_pending (token_hash, email, email_hash, ip_key, consent_version, created_at, expires_at)
  values (p_token_hash, p_email, p_email_hash, p_ip_key, p_version, p_now, p_expires_at)
  returning id into v_id;
  return query select 'send'::text, v_id;
end $$;

-- The confirmation email could not be sent: the signup goes, and with `p_release` (Resend refused
-- it, so it never counted) its reserved send is given back.
create function nett.news_abandon_signup(p_pending uuid, p_release boolean, p_at timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from nett.news_pending where id = p_pending and confirmed_at is null;
  if found and p_release then
    perform nett.news_release_send('confirmations', p_at);
  end if;
end $$;

-- The confirmation's POST (D-189):
--   'confirmed' the token was pending and alive: consent is recorded (source footer) on the account
--               that has this confirmed address, else on the address's footer subscriber; the
--               address leaves the pending row (a footer subscriber keeps it until Resend holds it);
--   'confirmed' also for a token already used whose subscriber is still subscribed (a second tap);
--   'expired'   unknown, past its 7 days, or used by someone no longer subscribed.
-- Returns the outcome and the subscriber to sync (null unless confirmed).
-- The account whose confirmed address this is (the oldest, should Auth ever hold two), or null.
-- PL/pgSQL so the bare image's older auth.users (no email_confirmed_at) can still load the migration.
create function nett.news_account_for(p_email text) returns uuid
language plpgsql stable set search_path = '' as $$
begin
  return (select u.id from auth.users u
          where lower(u.email) = lower(p_email) and u.email_confirmed_at is not null
          order by u.created_at limit 1);
end $$;

create function nett.news_confirm(p_token_hash text, p_now timestamptz)
returns table (outcome text, subscriber_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  v_pending nett.news_pending;
  v_owner uuid;
  v_sub uuid;
begin
  select * into v_pending from nett.news_pending where token_hash = p_token_hash for update;
  if not found then
    return query select 'expired'::text, null::uuid;
    return;
  end if;
  if v_pending.confirmed_at is not null then
    if exists (select 1 from nett.news_subscribers s
               where s.id = v_pending.subscriber_id and s.state = 'subscribed') then
      return query select 'confirmed'::text, v_pending.subscriber_id;
    else
      return query select 'expired'::text, null::uuid;
    end if;
    return;
  end if;
  if v_pending.expires_at <= p_now then
    return query select 'expired'::text, null::uuid;
    return;
  end if;
  -- One lock order everywhere: the owner first, then the address. The owner is read before its lock
  -- can be taken, so it is read again under the address lock: an account that confirmed this address
  -- meanwhile (or let it go) makes the first read stale, and the confirmation is refused as retryable
  -- (40001) rather than recorded on the wrong subscriber. The next tap reads the owner afresh.
  v_owner := nett.news_account_for(v_pending.email);
  if v_owner is not null then
    perform pg_advisory_xact_lock(hashtextextended('nett.news.owner:' || v_owner::text, 0));
  end if;
  perform pg_advisory_xact_lock(hashtextextended('nett.news:' || v_pending.email_hash, 0));
  if nett.news_account_for(v_pending.email) is distinct from v_owner then
    raise exception 'nett.news_confirm: the address''s account changed meanwhile' using errcode = '40001';
  end if;
  if v_owner is not null then
    perform nett.news_adopt_footer(v_owner);
    select s.id into v_sub from nett.news_subscribers s where s.owner_id = v_owner;
    if v_sub is null then
      v_sub := nett.news_new_subscriber(v_owner, null, null, p_now);
    end if;
  else
    select s.id into v_sub from nett.news_subscribers s where s.email_hash = v_pending.email_hash;
    if v_sub is null then
      v_sub := nett.news_new_subscriber(null, v_pending.email_hash, v_pending.email, p_now);
    else
      update nett.news_subscribers s set email = v_pending.email
      where s.id = v_sub and (s.resend_contact_id is null or s.welcome_sent_at is null);
    end if;
  end if;
  perform nett.news_record(v_sub, 'subscribed', 'footer', v_pending.consent_version, null, p_now, true);
  update nett.news_pending set confirmed_at = p_now, email = null, subscriber_id = v_sub
  where id = v_pending.id;
  return query select 'confirmed'::text, v_sub;
end $$;

-- A withdrawal by the subscriber's own link (the one-click unsubscribe). Returns whether the state
-- changed; false for an unknown subscriber too (nothing to stop).
create function nett.news_withdraw(p_subscriber uuid, p_at timestamptz) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from nett.news_subscribers where id = p_subscriber) then
    return false;
  end if;
  return nett.news_record(p_subscriber, 'withdrawn', 'unsubscribe_link', null, null, p_at, false);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Resend's webhook.

-- Applies one verified Resend event once per delivery id (D-190):
--   'unsubscribed' withdraws the subscribers holding the contact; when no subscriber holds that id
--                  (an out-of-date stored id), those of the contact's address;
--   'bounced'      (permanent) counts a bounce and withdraws the address's subscribers;
--   'soft_bounced' counts a bounce only;
--   'complained'   counts a complaint and withdraws the address's subscribers.
-- An event older than the subscriber's latest choice changes nothing (nett.news_change_applies).
-- The addresses are only compared, lower-cased, never stored. Returns 'applied' or 'duplicate'.
create function nett.news_apply_event(
  p_event_id text, p_kind text, p_contact_id text, p_emails text[], p_at timestamptz, p_now timestamptz
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_reason text;
  v_ids uuid[];
  v_sub uuid;
  v_emails text[] := coalesce(
    (select array_agg(distinct lower(e)) from unnest(p_emails) as e where e is not null), '{}');
begin
  if p_kind not in ('unsubscribed', 'bounced', 'soft_bounced', 'complained') then
    raise exception 'nett.news_apply_event: unknown kind' using errcode = '22023';
  end if;
  if cardinality(v_emails) > 50 then
    raise exception 'nett.news_apply_event: at most 50 addresses' using errcode = '22023';
  end if;
  insert into nett.news_resend_events (id, received_at) values (p_event_id, p_now)
  on conflict (id) do nothing;
  if not found then
    return 'duplicate';
  end if;
  if p_kind in ('bounced', 'soft_bounced') then
    perform nett.news_count_event('bounces', p_at);
  elsif p_kind = 'complained' then
    perform nett.news_count_event('complaints', p_at);
  end if;
  if p_kind = 'soft_bounced' then
    return 'applied';
  end if;
  if p_kind = 'unsubscribed' and p_contact_id is not null then
    select array_agg(s.id order by s.id) into v_ids from nett.news_subscribers s
    where s.resend_contact_id = p_contact_id;
  end if;
  if v_ids is null then
    select array_agg(s.id order by s.id) into v_ids from nett.news_subscribers s
    where s.email_hash = any (select nett.news_email_hash(e) from unnest(v_emails) as e)
       or s.owner_id in (select u.id from auth.users u where lower(u.email) = any (v_emails));
  end if;
  v_reason := case p_kind when 'bounced' then 'bounced' when 'complained' then 'complained' else 'unsubscribed' end;
  -- The rows in id order, as every path that locks more than one subscriber row takes them.
  perform 1 from nett.news_subscribers where id = any (coalesce(v_ids, '{}')) order by id for update;
  foreach v_sub in array coalesce(v_ids, '{}') loop
    perform nett.news_record(v_sub, 'withdrawn', 'resend', null, v_reason, p_at, false);
  end loop;
  return 'applied';
end $$;

-- ---------------------------------------------------------------------------------------------
-- The hourly jobs (D-180) and the immediate sync after a confirmation or an unsubscribe.

-- An account's properties as Resend may hold them, raw: the bank codes of its open bank, card and
-- wallet places (sorted, each once), and the setup steps done, in @nett/core news.ts SETUP_STEPS
-- order. Codes only, never amounts or ledger data (docs/email.md). @nett/core contactProperties
-- keeps only the codes its catalog knows.
create function nett.news_account_properties(p_owner uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'banks', to_jsonb(array(
      select distinct a.bank_code from nett.accounts a
      where a.owner_id = p_owner and a.bank_code is not null and a.archived_at is null
        and a.kind in ('bank', 'credit_card', 'wallet')
      order by 1)),
    'setup', to_jsonb(array_remove(array[
      case when exists (select 1 from nett.profiles p
                        where p.owner_id = p_owner and p.onboarding ? 'picture_saved_at')
           then 'picture' end,
      case when exists (select 1 from nett.originals o where o.owner_id = p_owner and o.kind = 'sms')
           then 'sms' end,
      case when exists (select 1 from nett.statement_imports i
                        where i.owner_id = p_owner and i.status = 'reconciled')
           then 'statement' end,
      case when exists (select 1 from nett.push_subscriptions w where w.owner_id = p_owner)
             or exists (select 1 from nett.apns_tokens t where t.owner_id = p_owner)
           then 'notifications' end
    ], null)))
$$;

-- What a subscriber's contact needs, for the sync: claims up to p_limit subscribers whose state
-- Resend has not heard yet (or just p_only), due first, each leased for 15 minutes. For an account:
-- its address and its properties now; for a footer subscriber: its address while Resend has none,
-- and empty properties. With what Resend was last told, so the sync pushes only what changed, and
-- the sync epoch, which the push hands back when it reports.
create function nett.news_claim_sync(p_now timestamptz, p_limit integer, p_only uuid)
returns table (
  id uuid, owner_id uuid, state text, revision bigint, resend_contact_id text,
  contact_email_hash text, email text, attempts integer, properties jsonb, synced_state text,
  synced_properties jsonb, sync_epoch bigint
)
language plpgsql security definer set search_path = '' as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'nett.news_claim_sync: limit must be 1 to 500' using errcode = '22023';
  end if;
  return query
    with due as (
      select s.id from nett.news_subscribers s
      where s.synced_revision < s.revision and s.next_sync_at <= p_now
        and (p_only is null or s.id = p_only)
      order by s.next_sync_at, s.id
      limit p_limit
      for update skip locked
    ), leased as (
      update nett.news_subscribers s set next_sync_at = p_now + interval '15 minutes'
      from due where s.id = due.id
      returning s.*
    )
    select l.id, l.owner_id, l.state, l.revision, l.resend_contact_id, l.contact_email_hash,
      coalesce(l.email, (select lower(u.email) from auth.users u where u.id = l.owner_id)),
      l.sync_attempts,
      case when l.owner_id is null then '{"banks": [], "setup": []}'::jsonb
           else nett.news_account_properties(l.owner_id) end,
      l.synced_state, l.synced_properties, l.sync_epoch
    from leased l
    order by l.next_sync_at, l.id;
end $$;

-- The hourly check that keeps an account's properties at Resend current: up to p_limit subscribed
-- accounts with a contact, nothing pending and no sync holding them (next_sync_at passed), least
-- recently checked first, compared with what Resend was last told; a change makes the row due for
-- the sync. Returns how many changed.
create function nett.news_mark_property_changes(p_now timestamptz, p_limit integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_changed integer;
begin
  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'nett.news_mark_property_changes: limit must be 1 to 1000' using errcode = '22023';
  end if;
  with batch as (
    select s.id, s.owner_id, s.synced_properties from nett.news_subscribers s
    where s.state = 'subscribed' and s.owner_id is not null and s.resend_contact_id is not null
      and s.synced_revision = s.revision and s.next_sync_at <= p_now
    order by s.properties_checked_at nulls first, s.id
    limit p_limit
    for update skip locked
  ), checked as (
    select b.id, nett.news_account_properties(b.owner_id) is distinct from b.synced_properties as changed
    from batch b
  ), touched as (
    update nett.news_subscribers s set
      properties_checked_at = p_now,
      revision = s.revision + case when c.changed then 1 else 0 end,
      next_sync_at = case when c.changed then least(s.next_sync_at, p_now) else s.next_sync_at end
    from checked c where s.id = c.id
    returning c.changed
  )
  select count(*) filter (where changed) into v_changed from touched;
  return v_changed;
end $$;

-- The sync found the contact unsubscribed at Resend while Nett's record says subscribed (a webhook
-- Nett missed): the withdrawal is recorded, as Resend's. Returns whether the state changed.
create function nett.news_resend_unsubscribed(p_id uuid, p_at timestamptz) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from nett.news_subscribers where id = p_id) then
    return false;
  end if;
  return nett.news_record(p_id, 'withdrawn', 'resend', null, 'unsubscribed', p_at, false);
end $$;

-- The sync told Resend about revision p_revision: the contact it now has (null: none), the hash of
-- the address it was made with, and what Resend now holds (p_synced_state, p_synced_properties;
-- null properties: none pushed). A footer address goes once Resend holds it and the welcome is done.
-- A change made meanwhile stays due. When the subscriber is gone (the account was deleted while the
-- sync ran), the contact the sync made is queued for deletion like the trigger's (D-191):
-- 'gone_queued'.
--
-- Stale ('stale'): another push of this subscriber reported after this one was claimed (its sync
-- epoch then, p_claimed_epoch, has moved). A change ends the hourly job's lease, so a confirmation's
-- or an unsubscribe's own sync can overlap the job's, and Resend holds whichever landed last, in any
-- order. Every report moves the epoch, so only the first report since a claim is recorded as what
-- Resend holds: every push that reported before that claim had landed before it, and every push
-- still on its way reports later, finds the epoch moved and records what Resend holds as unknown
-- (the contact it made or found is kept, never orphaned; synced_state null, so the next push sends
-- the whole state), with the row due at once. Returns 'synced', 'stale', 'gone_queued' or 'gone'.
create function nett.news_finish_sync(
  p_id uuid, p_revision bigint, p_contact_id text, p_contact_email_hash text, p_owner uuid, p_now timestamptz,
  p_synced_state text, p_synced_properties jsonb, p_claimed_epoch bigint
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_epoch bigint;
begin
  select sync_epoch into v_epoch from nett.news_subscribers where id = p_id for update;
  if not found then
    if p_owner is not null and p_contact_id is not null then
      perform nett.queue_deletion_followup('resend_contact', p_owner::text || ':' || p_contact_id, p_now);
      return 'gone_queued';
    end if;
    return 'gone';
  end if;
  if v_epoch is distinct from p_claimed_epoch then
    perform nett.news_mark_unsettled(p_id, p_contact_id, p_contact_email_hash, p_now);
    return 'stale';
  end if;
  update nett.news_subscribers set
    sync_epoch = sync_epoch + 1,
    synced_revision = least(p_revision, revision),
    synced_state = p_synced_state,
    synced_properties = p_synced_properties,
    resend_contact_id = p_contact_id,
    contact_email_hash = case when p_contact_id is null then null else p_contact_email_hash end,
    email = case when p_contact_id is not null and welcome_due_at is null then null else email end,
    sync_attempts = 0,
    sync_error = null,
    next_sync_at = case when revision > p_revision then p_now else next_sync_at end
  where id = p_id;
  perform nett.news_keep_contact(p_contact_id);
  return 'synced';
end $$;

-- A contact id stored on a subscriber again: Resend keeps one contact per address, so a new
-- subscriber for the address of a deleted account finds the contact that account left. Its queued
-- deletion (D-191) is dropped, given up or not, so the follow-up never deletes a contact someone
-- holds. Null: nothing.
create function nett.news_keep_contact(p_contact_id text) returns void
language sql set search_path = '' as $$
  delete from nett.deletion_followups
  where kind = 'resend_contact' and split_part(subject, ':', 2) = p_contact_id
$$;

-- What Resend holds for a subscriber is unknown: another push reported after this one was claimed,
-- and Resend holds whichever landed last. It counts as a report: the epoch moves. The contact this push made or found is kept (p_contact_id
-- null: whatever is recorded stays), the state is recorded as unknown (the next push sends all of
-- it), and the row is due again at p_now.
create function nett.news_mark_unsettled(
  p_id uuid, p_contact_id text, p_contact_email_hash text, p_now timestamptz
) returns void
language sql set search_path = '' as $$
  update nett.news_subscribers set
    resend_contact_id = coalesce(p_contact_id, resend_contact_id),
    contact_email_hash = case when p_contact_id is null then contact_email_hash else p_contact_email_hash end,
    synced_state = null,
    synced_properties = null,
    sync_epoch = sync_epoch + 1,
    revision = revision + 1,
    next_sync_at = p_now
  where id = p_id;
  select nett.news_keep_contact(p_contact_id);
$$;

-- The sync did not finish: Resend answered with a failure (p_error, counted) or the job's budget
-- stopped it mid-call (p_error null, not counted). Either may still have landed at Resend, so it is
-- a report like a finish: the epoch moves. When another push reported since this one was claimed
-- (p_claimed_epoch moved), what Resend holds is unknown: marked unsettled and due at once. Otherwise
-- due again at p_next_at.
create function nett.news_fail_sync(
  p_id uuid, p_next_at timestamptz, p_error text, p_claimed_epoch bigint, p_now timestamptz
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_epoch bigint;
begin
  select sync_epoch into v_epoch from nett.news_subscribers where id = p_id for update;
  if not found then
    return;
  end if;
  if v_epoch is distinct from p_claimed_epoch then
    perform nett.news_mark_unsettled(p_id, null, null, p_now);
    return;
  end if;
  update nett.news_subscribers
  set sync_epoch = sync_epoch + 1,
      sync_attempts = sync_attempts + case when p_error is null then 0 else 1 end,
      sync_error = coalesce(p_error, sync_error),
      next_sync_at = p_next_at
  where id = p_id;
end $$;

-- Whether any subscriber holds this Resend contact now: a resend_contact follow-up then leaves it
-- alone (D-191), as it is that subscriber's.
create function nett.news_contact_held(p_contact_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from nett.news_subscribers where resend_contact_id = p_contact_id)
$$;

-- A resend_contact follow-up deleted p_contact_id at Resend (or found it gone). A subscriber that
-- stored it in the meantime (its sync found the contact by address between the follow-up's check and
-- the delete) is marked unsettled and due, so its next push makes the contact again. Rows are locked
-- in id order. Returns how many.
create function nett.news_contact_deleted(p_contact_id text, p_now timestamptz) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_count integer := 0;
begin
  for v_id in
    select id from nett.news_subscribers where resend_contact_id = p_contact_id order by id for update
  loop
    perform nett.news_mark_unsettled(v_id, null, null, p_now);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- Claims up to p_limit welcome emails due (subscribed, never sent), each leased for 15 minutes: the
-- subscriber, its address (an account's, or a footer address kept for it), the failed tries so far,
-- when it was first due, and whether it is a footer subscriber (no bank picks: a shorter welcome).
create function nett.news_claim_welcome(p_now timestamptz, p_limit integer)
returns table (id uuid, email text, attempts integer, due_since timestamptz, footer boolean)
language plpgsql security definer set search_path = '' as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'nett.news_claim_welcome: limit must be 1 to 500' using errcode = '22023';
  end if;
  return query
    with due as (
      select s.id, s.welcome_due_at, coalesce(s.welcome_first_due_at, s.welcome_due_at) as first_due
      from nett.news_subscribers s
      where s.welcome_due_at <= p_now and s.welcome_sent_at is null and s.state = 'subscribed'
      order by s.welcome_due_at, s.id
      limit p_limit
      for update skip locked
    ), leased as (
      update nett.news_subscribers s set welcome_due_at = p_now + interval '15 minutes'
      from due where s.id = due.id
      returning s.id, s.owner_id, s.email, s.welcome_attempts, due.welcome_due_at as was_due, due.first_due
    )
    select l.id, coalesce(l.email, (select lower(u.email) from auth.users u where u.id = l.owner_id)),
      l.welcome_attempts, l.first_due, l.owner_id is null
    from leased l
    order by l.was_due, l.id;
end $$;

-- Whether a claimed welcome is still to be sent, read just before the send: still subscribed, not
-- sent, still due (a withdrawal clears it). A withdrawal seconds before the send gets no welcome.
create function nett.news_welcome_still_due(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from nett.news_subscribers
    where id = p_id and state = 'subscribed' and welcome_sent_at is null and welcome_due_at is not null)
$$;

-- The welcome email went (or, `p_sent` false, is given up): it is not due again, and a footer
-- address goes once Resend holds the contact.
create function nett.news_finish_welcome(p_id uuid, p_sent boolean, p_at timestamptz) returns void
language sql security definer set search_path = '' as $$
  update nett.news_subscribers
  set welcome_sent_at = case when p_sent then p_at else welcome_sent_at end, welcome_due_at = null,
      email = case when resend_contact_id is not null then null else email end
  where id = p_id
$$;

-- The welcome email waits: due again at p_next_at; with p_failed, a failed try is counted.
create function nett.news_defer_welcome(p_id uuid, p_next_at timestamptz, p_failed boolean) returns void
language sql security definer set search_path = '' as $$
  update nett.news_subscribers
  set welcome_due_at = p_next_at, welcome_attempts = welcome_attempts + case when p_failed then 1 else 0 end
  where id = p_id and welcome_sent_at is null and welcome_due_at is not null
$$;

-- Deletes expired pending signups (counting the unconfirmed ones on their expiry day), applied
-- webhook ids older than 3 days and counters older than 90 days. Returns how many pending signups went.
create function nett.news_prune(p_now timestamptz) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_pending integer;
begin
  insert into nett.news_daily as d (day, expired)
  select nett.news_day(p.expires_at), count(*)::integer from nett.news_pending p
  where p.expires_at <= p_now and p.confirmed_at is null
  group by 1
  on conflict (day) do update set expired = d.expired + excluded.expired;
  delete from nett.news_pending where expires_at <= p_now;
  get diagnostics v_pending = row_count;
  delete from nett.news_resend_events where received_at < p_now - interval '3 days';
  delete from nett.news_daily where day < nett.news_day(p_now - interval '90 days');
  return v_pending;
end $$;

revoke all on function nett.news_email_hash(text), nett.news_mark_unsettled(uuid, text, text, timestamptz),
  nett.news_account_for(text),
  nett.news_keep_contact(text), nett.news_contact_held(text), nett.news_contact_deleted(text, timestamptz),
  nett.news_change_applies(text, timestamptz, text, timestamptz),
  nett.news_day(timestamptz), nett.news_reserve_send(text, timestamptz, integer),
  nett.news_release_send(text, timestamptz), nett.news_sent_on(timestamptz),
  nett.news_count_event(text, timestamptz), nett.news_new_subscriber(uuid, text, text, timestamptz),
  nett.news_record(uuid, text, text, text, text, timestamptz, boolean), nett.news_adopt_footer(uuid),
  nett.news_on_auth_user(), nett.news_on_subscriber_deleted(),
  nett.news_record_my_consent(boolean, text, text, timestamptz),
  nett.news_begin_signup(text, text, text, text, text, timestamptz, timestamptz, integer, integer, integer),
  nett.news_abandon_signup(uuid, boolean, timestamptz), nett.news_confirm(text, timestamptz),
  nett.news_withdraw(uuid, timestamptz),
  nett.news_apply_event(text, text, text, text[], timestamptz, timestamptz),
  nett.news_claim_sync(timestamptz, integer, uuid),
  nett.news_finish_sync(uuid, bigint, text, text, uuid, timestamptz, text, jsonb, bigint),
  nett.news_account_properties(uuid), nett.news_mark_property_changes(timestamptz, integer),
  nett.news_resend_unsubscribed(uuid, timestamptz),
  nett.news_fail_sync(uuid, timestamptz, text, bigint, timestamptz), nett.news_claim_welcome(timestamptz, integer),
  nett.news_welcome_still_due(uuid), nett.news_finish_welcome(uuid, boolean, timestamptz), nett.news_defer_welcome(uuid, timestamptz, boolean),
  nett.news_prune(timestamptz)
  from public, anon, authenticated;

-- The system path (the `news` and `jobs` functions, as nett_app).
grant execute on function nett.news_reserve_send(text, timestamptz, integer),
  nett.news_release_send(text, timestamptz), nett.news_sent_on(timestamptz),
  nett.news_begin_signup(text, text, text, text, text, timestamptz, timestamptz, integer, integer, integer),
  nett.news_abandon_signup(uuid, boolean, timestamptz), nett.news_confirm(text, timestamptz),
  nett.news_withdraw(uuid, timestamptz),
  nett.news_apply_event(text, text, text, text[], timestamptz, timestamptz),
  nett.news_claim_sync(timestamptz, integer, uuid),
  nett.news_finish_sync(uuid, bigint, text, text, uuid, timestamptz, text, jsonb, bigint),
  nett.news_mark_property_changes(timestamptz, integer),
  nett.news_resend_unsubscribed(uuid, timestamptz),
  nett.news_fail_sync(uuid, timestamptz, text, bigint, timestamptz), nett.news_claim_welcome(timestamptz, integer),
  nett.news_welcome_still_due(uuid), nett.news_contact_held(text),
  nett.news_contact_deleted(text, timestamptz), nett.news_finish_welcome(uuid, boolean, timestamptz), nett.news_defer_welcome(uuid, timestamptz, boolean),
  nett.news_prune(timestamptz)
  to nett_app, service_role;

-- The person's own choice, inside their own transaction (withUser): owner = auth.uid(), never input.
grant execute on function nett.news_record_my_consent(boolean, text, text, timestamptz) to authenticated;

-- Start over keeps the news record (20261210121000_billing.sql's list, plus the two news tables).
create or replace function nett.workspace_kept_tables() returns text[]
language sql immutable set search_path = '' as $$
  select array['profiles', 'devices', 'agent_tokens', 'oauth_grants', 'push_subscriptions',
               'audit_log', 'ingest_rate', 'apns_tokens', 'app_rate', 'entitlements',
               'news_subscribers', 'news_consents']::text[]
$$;
