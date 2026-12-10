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
  -- A footer subscriber's address, only while it may be needed: an unknown row's full push goes by
  -- address, and a push still in flight may leave the row unknown again, so it goes an hour after a
  -- definite success that still stands, once the welcome is done (news_prune).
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
  -- How a full push tells a contact it finds unsubscribed at Resend apart (the sync's contract,
  -- docs/email.md; @nett/core news.ts unsubscribedByPerson): the person's own act there, whose
  -- webhook was lost (recorded as their withdrawal, never undone), or one Nett may have made itself
  -- or older than their latest subscribe (re-subscribed). It is the person's when a push claimed at or
  -- after doubt_epoch (the epoch after their latest subscribe in Nett, or after a withdrawal's push
  -- reported) had its subscribe answer: confirmed_epoch, that push's claim epoch, for the stored
  -- contact only (a contact found for the address that is not the stored one has no known history).
  -- The times of the two (subscribed_at, confirmed_at) decide the same when two rows merge.
  subscribed_at timestamptz,
  confirmed_at timestamptz,
  confirmed_epoch bigint,
  doubt_epoch bigint,
  -- Other contacts known the same way: Resend surely held each subscribed after the person's latest
  -- subscribe and Nett's own last unsubscribe, when it stopped being the stored one (a push replaced
  -- it, or a merge kept the other record's), so one found unsubscribed is the person's own act too.
  -- checked_at: the earliest of their confirmations, which a merge compares with the other record's
  -- latest subscribe. Emptied by a subscribe, a withdrawal's push and a definite success.
  checked_contacts text[] not null default '{}' check (
    cardinality(checked_contacts) <= 20
    and array_to_string(checked_contacts, ',') ~ '^([A-Za-z0-9-]{1,64}(,[A-Za-z0-9-]{1,64})*)?$'
  ),
  checked_at timestamptz,
  -- The other contacts Nett stored for this subscriber (an old address's, a merged footer
  -- subscription's, one a push replaced): the next full push deletes each no other subscriber holds,
  -- and an account's deletion queues them all (D-191).
  other_contacts text[] not null default '{}' check (
    cardinality(other_contacts) <= 20
    and array_to_string(other_contacts, ',') ~ '^([A-Za-z0-9-]{1,64}(,[A-Za-z0-9-]{1,64})*)?$'
  ),
  -- An account's old addresses (it changed address while a push may have made a contact for the old
  -- one without learning its id): the next full push removes the contact for each that no live
  -- subscriber has, then forgets it; an account's deletion queues them. Kept only until then.
  other_addresses text[] not null default '{}' check (
    cardinality(other_addresses) <= 5
    and array_to_string(other_addresses, ' ') !~ '[[:upper:][:cntrl:]]'
  ),
  -- When a push last surely succeeded (a definite report): a footer address goes an hour after it
  -- (news_prune), once nothing can still be in flight.
  settled_at timestamptz,
  -- Set when a push's answer was lost (its request may still be finishing at Resend): no push of
  -- this subscriber is claimed before it, so a request Resend finishes late lands before the next
  -- push (the sync's contract, docs/email.md). Cleared by a definite success.
  settle_until timestamptz,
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

-- The latest withdrawal Resend reported for each address (an unsubscribe, a permanent bounce, a
-- complaint), by the address's hash only: an account that takes the address later is held to it when
-- it is newer than the account's own latest choice (news_readdressed). Kept a year.
create table nett.news_address_withdrawals (
  email_hash text primary key check (email_hash ~ '^[0-9a-f]{64}$'),
  at timestamptz not null
);
alter table nett.news_address_withdrawals enable row level security;
alter table nett.news_address_withdrawals force row level security;
revoke all on nett.news_address_withdrawals from public, anon, authenticated, service_role;

-- Contacts a deletion may have removed at Resend (D-191), written just before the call: a push that
-- found or made one does not settle on it, and the next push makes a new contact for the address.
-- When a subscriber's own full push removed it (an old address's contact, a merged one), that
-- subscriber is named, so Resend's webhook for an unsubscribe the person made there before it went
-- still reaches them (news_apply_event). Kept 30 days (news_prune).
create table nett.news_contact_tombstones (
  contact_id text primary key check (contact_id ~ '^[A-Za-z0-9-]{1,64}$'),
  at timestamptz not null,
  subscriber_id uuid
);
alter table nett.news_contact_tombstones enable row level security;
alter table nett.news_contact_tombstones force row level security;
revoke all on nett.news_contact_tombstones from public, anon, authenticated, service_role;

-- A `resend_contact` follow-up names the account and the contact, `<owner id>:<contact id>` (the
-- owner id lowercase, as the database writes it), so the hourly job can confirm the account is gone
-- before it deletes the contact (D-180, D-191). The account's address and the old ones its pushes have
-- not cleaned yet are named too, `<owner id>:<address>` (lowercase), so the deletion also reaches a
-- contact a push made but never recorded (one whose answer was lost). Any other subject could never
-- be acted on.
alter table nett.deletion_followups add constraint deletion_followups_resend_contact check (
  kind <> 'resend_contact'
  or subject ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[A-Za-z0-9-]{1,64}$'
  or (subject ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[^@:[:space:][:cntrl:]]+@[^@:[:space:][:cntrl:]]+$'
      and subject = lower(subject) and length(subject) <= 291)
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

-- What Resend holds for a subscriber becomes unknown (the sync's contract, docs/email.md). Every path
-- that changes the address, the stored contact or the state calls it (news_record, so a footer
-- confirmation and the webhook too; a merge; an address change; a deleted contact), as does a push
-- that reports after another: the epoch moves (a push claimed before reports stale), the next push
-- is a full push by address, and it is due at once.
create function nett.news_unsettle(p_id uuid, p_now timestamptz) returns void
language sql set search_path = '' as $$
  update nett.news_subscribers set
    sync_epoch = sync_epoch + 1,
    synced_state = null,
    synced_properties = null,
    revision = revision + 1,
    next_sync_at = greatest(least(next_sync_at, p_now), coalesce(settle_until, '-infinity')),
    sync_attempts = 0,
    sync_error = null
  where id = p_id
$$;

-- A list of contact ids without one (null: none), each once, in order.
create function nett.news_contacts_without(p_ids text[], p_without text) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct c order by c), '{}') from unnest(p_ids) c
  where c is not null and c is distinct from p_without
$$;

-- Records one consent change for a subscriber (locked here): a consent row and the subscriber's
-- new state, when nett.news_change_applies says it applies. `p_reaffirm`: a subscribe that changes
-- nothing is still recorded (a confirmed footer signup is an act of consent with its own wording).
-- Either way what Resend holds becomes unknown (news_unsettle), so the next push is a full push, due
-- at once. A subscribe makes the welcome due, once ever (D-189 as amended), and is the person's
-- latest subscribe: Resend's unsubscribe may be undone only after a push surely held them subscribed
-- since (doubt_epoch). A withdrawal cancels a welcome not yet sent; a footer address stays until
-- news_prune drops it. Returns whether the state changed.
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
    -- Subscribed again by someone already subscribed (a footer confirmation): Resend is brought to
    -- subscribed once more, even where they had unsubscribed there before this.
    update nett.news_subscribers set subscribed_at = greatest(subscribed_at, p_at) where id = p_subscriber;
    perform nett.news_unsettle(p_subscriber, p_at);
    update nett.news_subscribers set doubt_epoch = sync_epoch, checked_contacts = '{}', checked_at = null
    where id = p_subscriber;
    return false;
  end if;
  update nett.news_subscribers set
    state = p_state,
    state_at = p_at,
    subscribed_at = case when p_state = 'subscribed' then greatest(subscribed_at, p_at) else subscribed_at end,
    welcome_due_at = case when p_state = 'withdrawn' then null
                          when welcome_sent_at is null then coalesce(welcome_due_at, p_at)
                          else welcome_due_at end,
    welcome_first_due_at = case when p_state = 'subscribed' and welcome_sent_at is null and welcome_due_at is null
                                then p_at else welcome_first_due_at end
  where id = p_subscriber;
  perform nett.news_unsettle(p_subscriber, p_at);
  if p_state = 'subscribed' then
    update nett.news_subscribers set doubt_epoch = sync_epoch, checked_contacts = '{}', checked_at = null
    where id = p_subscriber;
  end if;
  return true;
end $$;

-- A footer subscription for the account's confirmed address joins the account (D-188): the footer
-- row becomes the account's, or, when the account already has one, its consent rows move to it, the
-- later state wins (a withdrawal on a tie) and the footer row goes, its welcome with it: sent by
-- either row means sent, else due at the earliest of those due, so a person is welcomed exactly
-- once and a long-withdrawn account never gives a fresh subscription's welcome up at once.
-- Serialized with the footer's confirmation by locks on the owner, then the address's hash (the one
-- order every path takes); the two rows are then locked in id order, as every path that locks
-- more than one subscriber row takes them.
--
-- Contacts: the footer's is the one for the account's address now (Resend keeps one per address),
-- so it becomes the stored one; the account's own, made for an older address, joins the others. A
-- merge leaves what Resend holds unknown (the sync's contract), so the next push is a full push by
-- address: neither contact is left subscribed alone. Returns whether a footer row was found.
create function nett.news_adopt_footer(p_owner uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
  v_hash text;
  v_footer nett.news_subscribers;
  v_account nett.news_subscribers;
  v_from_footer boolean;
  v_state text;
  v_sent timestamptz;
  v_due timestamptz;
  v_decided boolean;
  v_account_decided boolean;
  v_account_checked boolean;
  v_footer_checked boolean;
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
    update nett.news_subscribers set owner_id = p_owner, email_hash = null, email = null where id = v_footer.id;
    update nett.news_consents set owner_id = p_owner where subscriber_id = v_footer.id;
    perform nett.news_unsettle(v_footer.id, now());
    return true;
  end if;
  v_from_footer := nett.news_change_applies(v_account.state, v_account.state_at, v_footer.state, v_footer.state_at);
  v_state := case when v_from_footer then v_footer.state else v_account.state end;
  v_sent := least(v_account.welcome_sent_at, v_footer.welcome_sent_at);
  v_decided := v_footer.confirmed_epoch is not null
    and v_footer.confirmed_epoch >= coalesce(v_footer.doubt_epoch, v_footer.confirmed_epoch)
    and (v_account.subscribed_at is null or v_account.subscribed_at <= v_footer.confirmed_at);
  -- What each record knows of its contacts holds in the merged one only when it is newer than the
  -- other record's latest subscribe: the account's stored contact, and each side's checked ones.
  v_account_decided := v_account.confirmed_epoch is not null
    and v_account.confirmed_epoch >= coalesce(v_account.doubt_epoch, v_account.confirmed_epoch)
    and (v_footer.subscribed_at is null or v_footer.subscribed_at <= v_account.confirmed_at);
  v_account_checked := cardinality(v_account.checked_contacts) > 0
    and (v_footer.subscribed_at is null or v_footer.subscribed_at <= v_account.checked_at);
  v_footer_checked := cardinality(v_footer.checked_contacts) > 0
    and (v_account.subscribed_at is null or v_account.subscribed_at <= v_footer.checked_at);
  v_due := case when v_sent is not null or v_state = 'withdrawn' then null
                else least(v_account.welcome_due_at, v_footer.welcome_due_at) end;
  update nett.news_consents set subscriber_id = v_account.id, owner_id = p_owner
  where subscriber_id = v_footer.id;
  update nett.news_contact_tombstones set subscriber_id = v_account.id where subscriber_id = v_footer.id;
  delete from nett.news_subscribers where id = v_footer.id;
  update nett.news_subscribers set
    state = v_state,
    state_at = greatest(state_at, v_footer.state_at),
    -- The surviving state's history decides whether Resend's unsubscribe may be undone; an account's
    -- newer subscribe meets the footer's contact for the first time, so it may.
    -- The person's latest subscribe across both records; what Resend surely held goes with the
    -- contact kept (the footer's is the address's). The epochs follow below.
    subscribed_at = greatest(subscribed_at, v_footer.subscribed_at),
    confirmed_at = case when v_footer.resend_contact_id is not null then v_footer.confirmed_at else confirmed_at end,
    welcome_sent_at = v_sent,
    welcome_due_at = v_due,
    welcome_first_due_at = case
      when v_due is null then welcome_first_due_at
      else least(case when v_account.welcome_due_at is not null then v_account.welcome_first_due_at end,
                 case when v_footer.welcome_due_at is not null then v_footer.welcome_first_due_at end)
    end,
    welcome_attempts = greatest(welcome_attempts, v_footer.welcome_attempts),
    resend_contact_id = coalesce(v_footer.resend_contact_id, resend_contact_id),
    contact_email_hash = case when v_footer.resend_contact_id is null then contact_email_hash
                              else v_footer.contact_email_hash end,
    other_contacts = nett.news_contacts_without(
      other_contacts || v_footer.other_contacts || array[resend_contact_id],
      coalesce(v_footer.resend_contact_id, resend_contact_id)),
    -- The account's own contact, when the footer's is kept, keeps what was known of it.
    checked_contacts = nett.news_contacts_without(
      case when v_account_checked then checked_contacts else '{}' end
      || case when v_footer_checked then v_footer.checked_contacts else '{}' end
      || case when v_account_decided and v_footer.resend_contact_id is not null then array[resend_contact_id]
              else '{}' end,
      coalesce(v_footer.resend_contact_id, resend_contact_id)),
    checked_at = least(
      case when v_account_checked then checked_at end,
      case when v_footer_checked then v_footer.checked_at end,
      case when v_account_decided and v_footer.resend_contact_id is not null and resend_contact_id is not null
           then confirmed_at end)
  where id = v_account.id;
  perform nett.news_unsettle(v_account.id, now());
  -- The footer's epochs are another row's: carried over as a fact about now. Its contact was surely
  -- subscribed after the person's latest subscribe in either record (v_decided), or nothing is known.
  -- Without its contact, a footer subscribe newer than what the account's contact surely held doubts.
  update nett.news_subscribers set
    confirmed_epoch = case when v_footer.resend_contact_id is null then confirmed_epoch
                           when v_decided then sync_epoch end,
    doubt_epoch = case when v_footer.resend_contact_id is not null then sync_epoch
                       when v_footer.subscribed_at > coalesce(v_account.confirmed_at, '-infinity') then sync_epoch
                       else doubt_epoch end,
    checked_at = case when cardinality(checked_contacts) = 0 then null else checked_at end
  where id = v_account.id;
  return true;
end $$;

-- An account's address changed: what Resend holds for it is unknown (a full push by the new address
-- follows; what Resend surely held stays with the stored contact), a withdrawal Resend reported for
-- the new address newer than the account's latest choice applies, and the old address is kept for
-- that push to clean (a push in flight may have made a contact for it whose id Nett never learns).
-- The caller holds the owner's lock, or (the trigger's fallback) takes only the row's.
create function nett.news_readdressed(
  p_owner uuid, p_old_email text, p_new_email text, p_now timestamptz
) returns void
language plpgsql set search_path = '' as $$
declare
  v_id uuid;
  v_withdrawn_at timestamptz;
begin
  select id into v_id from nett.news_subscribers where owner_id = p_owner for update;
  if found then
    update nett.news_subscribers set
      other_addresses = case when p_old_email is null or lower(p_old_email) = any(other_addresses) then other_addresses
                             else (other_addresses || lower(p_old_email))[greatest(1, cardinality(other_addresses) - 3):] end
    where id = v_id;
    perform nett.news_unsettle(v_id, p_now);
    -- The person withdrew this address at Resend while no row held it: held to that when it is newer
    -- than the account's own latest choice (news_record decides, as for any late event).
    select at into v_withdrawn_at from nett.news_address_withdrawals
    where email_hash = nett.news_email_hash(p_new_email);
    if v_withdrawn_at is not null then
      perform nett.news_record(v_id, 'withdrawn', 'resend', null, 'unsubscribed', v_withdrawn_at, false);
    end if;
  end if;
end $$;

-- An account's address was confirmed or changed: a footer subscription for it joins the account
-- (adopt takes the owner's lock first, then the address's, as every path does), then a changed
-- address leaves the account's row unknown for a full push by it. On a failure (a lock it could not
-- take, say) it warns, and a changed address still leaves the row unknown and due (news_readdressed
-- again, needing only the row's lock); the merge waits for the next confirmation, opt-in or
-- withdrawal. If even that fails, the address change fails with it: never committed with the row
-- left known.
create function nett.news_on_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_readdressed boolean := false;
begin
  if tg_op = 'UPDATE' then
    v_readdressed := old.email is distinct from new.email;
  end if;
  begin
    if new.email_confirmed_at is not null then
      perform nett.news_adopt_footer(new.id);
    end if;
    if v_readdressed then
      perform pg_advisory_xact_lock(hashtextextended('nett.news.owner:' || new.id::text, 0));
      perform nett.news_readdressed(new.id, old.email, new.email, now());
    end if;
  exception when others then
    raise warning 'nett.news_on_auth_user: %', sqlstate;
    if v_readdressed then
      perform nett.news_readdressed(new.id, old.email, new.email, now());
    end if;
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

-- An account's subscriber row going (the account is being deleted: nothing else deletes one) queues
-- the deletion of every contact Nett stored for it, the current one and the others, in the same
-- transaction (D-191).
create function nett.news_on_subscriber_deleted() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_contact text;
begin
  foreach v_contact in array nett.news_contacts_without(old.other_contacts || array[old.resend_contact_id], null) loop
    perform nett.queue_deletion_followup('resend_contact', old.owner_id::text || ':' || v_contact, now());
  end loop;
  -- A tombstone keeps no link to a deleted account.
  update nett.news_contact_tombstones set subscriber_id = null where subscriber_id = old.id;
  return old;
end $$;
create trigger nett_news_subscriber_deleted after delete on nett.news_subscribers
  for each row when (old.owner_id is not null)
  execute function nett.news_on_subscriber_deleted();

-- An account going whose row Resend may hold more for than Nett stored: its address while what
-- Resend holds is unknown (a push whose answer was lost may have made a contact there), and each old
-- address its pushes have not cleaned yet, are queued too (`<owner id>:<address>`). A settled row
-- needs none: its stored contact is the address's, and a push still on its way queues the address
-- itself when it reports (news_report_gone). The address is personal data, so it is queued only then,
-- and stays only until the deletion is done, or given up for an operator (D-191).
create function nett.news_on_auth_user_deleted() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
begin
  for v_email in
    select distinct e from nett.news_subscribers s,
      unnest(s.other_addresses || case when s.synced_state is null then array[lower(old.email)] else '{}' end) e
    where s.owner_id = old.id and e is not null
  loop
    -- Two minutes on, so a request Resend may still be finishing for the address lands first.
    perform nett.queue_deletion_followup('resend_contact', old.id::text || ':' || v_email, now() + interval '2 minutes');
  end loop;
  return old;
end $$;
create trigger nett_news_on_auth_user_deleted before delete on auth.users
  for each row execute function nett.news_on_auth_user_deleted();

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
--   'unsubscribed' withdraws every subscriber the contact is about: those storing it (as the current
--                  contact or one their next push cleans up), the one whose push removed it (a
--                  tombstone: the webhook came after), those that have its address now, and an
--                  account that moved off the address before its push cleaned it (a contact made
--                  there by a push whose answer was lost is one Nett never learned the id of);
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
  select array_agg(s.id order by s.id) into v_ids from nett.news_subscribers s
  where (p_kind = 'unsubscribed' and p_contact_id is not null
         and (s.resend_contact_id = p_contact_id or p_contact_id = any (s.other_contacts)
              or s.id in (select t.subscriber_id from nett.news_contact_tombstones t where t.contact_id = p_contact_id)))
     or (p_kind = 'unsubscribed' and s.other_addresses && v_emails)
     or s.email_hash = any (select nett.news_email_hash(e) from unnest(v_emails) as e)
     or s.owner_id in (select u.id from auth.users u where lower(u.email) = any (v_emails));
  v_reason := case p_kind when 'bounced' then 'bounced' when 'complained' then 'complained' else 'unsubscribed' end;
  insert into nett.news_address_withdrawals as w (email_hash, at)
  select nett.news_email_hash(e), p_at from unnest(v_emails) as e
  on conflict (email_hash) do update set at = greatest(w.at, excluded.at);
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
-- and empty properties. With what Resend was last told (null: unknown, a full push), the sync epoch
-- the push hands back when it reports, the other contacts and addresses it cleans, and the times that
-- tell a contact found unsubscribed apart.
create function nett.news_claim_sync(p_now timestamptz, p_limit integer, p_only uuid)
returns table (
  id uuid, owner_id uuid, state text, revision bigint, resend_contact_id text,
  contact_email_hash text, email text, attempts integer, properties jsonb, synced_state text,
  synced_properties jsonb, sync_epoch bigint, other_contacts text[], other_addresses text[],
  confirmed_epoch bigint, doubt_epoch bigint, checked_contacts text[]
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
      l.synced_state, l.synced_properties, l.sync_epoch, l.other_contacts, l.other_addresses,
      l.confirmed_epoch, l.doubt_epoch, l.checked_contacts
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

-- A contact id stored on a subscriber again: Resend keeps one contact per address, so a new
-- subscriber for the address of a deleted account finds the contact that account left. Its queued
-- deletion (D-191) is dropped, given up or not, so the follow-up never deletes a contact someone
-- holds. Null: nothing.
create function nett.news_keep_contact(p_contact_id text) returns void
language sql set search_path = '' as $$
  delete from nett.deletion_followups
  where kind = 'resend_contact' and split_part(subject, ':', 2) = p_contact_id
$$;

-- Whether a deletion may have removed this contact at Resend (D-191): a push does not settle on it.
create function nett.news_contact_tombstoned(p_contact_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from nett.news_contact_tombstones where contact_id = p_contact_id)
$$;

-- A push that did not settle found or made p_contact_id: stored (so a deletion reaches it), and
-- returns whether it became the subscriber's current contact. It does when it is for the address the
-- subscriber has now: the contact it replaces joins the others, and so does what was known of it. A
-- contact for an address the subscriber no longer has (a push from before an address change) joins
-- the others, for the next full push to clean. One a deletion may have removed (tombstoned) is not
-- stored, and cleared if it was current. Null: nothing.
create function nett.news_store_contact(p_id uuid, p_contact_id text, p_contact_email_hash text) returns boolean
language plpgsql set search_path = '' as $$
declare
  v_current_hash text;
begin
  if p_contact_id is null then
    return false;
  end if;
  if nett.news_contact_tombstoned(p_contact_id) then
    update nett.news_subscribers set resend_contact_id = null, contact_email_hash = null
    where id = p_id and resend_contact_id = p_contact_id;
    return false;
  end if;
  select coalesce(s.email_hash, nett.news_email_hash(u.email)) into v_current_hash
  from nett.news_subscribers s left join auth.users u on u.id = s.owner_id where s.id = p_id;
  if p_contact_email_hash is not null and v_current_hash is not null and p_contact_email_hash <> v_current_hash then
    update nett.news_subscribers set
      other_contacts = nett.news_contacts_without(other_contacts || array[p_contact_id], resend_contact_id)
    where id = p_id;
    return false;
  end if;
  update nett.news_subscribers set
    other_contacts = nett.news_contacts_without(other_contacts || array[resend_contact_id], p_contact_id),
    -- The contact it replaces keeps what was known of it.
    checked_contacts = nett.news_contacts_without(
      checked_contacts || case when resend_contact_id is distinct from p_contact_id
                                    and confirmed_epoch >= coalesce(doubt_epoch, confirmed_epoch)
                               then array[resend_contact_id] else '{}' end, p_contact_id),
    checked_at = case when resend_contact_id is distinct from p_contact_id and resend_contact_id is not null
                           and confirmed_epoch >= coalesce(doubt_epoch, confirmed_epoch)
                      then least(checked_at, confirmed_at) else checked_at end,
    confirmed_at = case when resend_contact_id is distinct from p_contact_id then null else confirmed_at end,
    confirmed_epoch = case when resend_contact_id is distinct from p_contact_id then null else confirmed_epoch end,
    resend_contact_id = p_contact_id,
    contact_email_hash = p_contact_email_hash
  where id = p_id;
  perform nett.news_keep_contact(p_contact_id);
  return true;
end $$;

-- What a push claimed at epoch p_claimed_epoch (and time p_now) surely did, whatever its report;
-- called once its report moved the epoch. Its subscribe answered (p_confirmed): Resend surely held
-- the stored contact subscribed after that claim. It was a withdrawal's: its unsubscribe may land up
-- to now, so only a push claimed from here on can confirm the contact again (doubt_epoch).
create function nett.news_note_push(
  p_id uuid, p_claimed_epoch bigint, p_now timestamptz, p_claimed_state text, p_confirmed boolean
) returns void
language sql set search_path = '' as $$
  update nett.news_subscribers set
    confirmed_epoch = case when p_confirmed then greatest(confirmed_epoch, p_claimed_epoch) else confirmed_epoch end,
    confirmed_at = case when p_confirmed then greatest(confirmed_at, p_now) else confirmed_at end,
    doubt_epoch = case when p_claimed_state = 'withdrawn' then sync_epoch else doubt_epoch end,
    checked_contacts = case when p_claimed_state = 'withdrawn' then '{}' else checked_contacts end,
    checked_at = case when p_claimed_state = 'withdrawn' then null else checked_at end
  where id = p_id
$$;

-- Another push of this subscriber reported after this one was claimed (the epoch moved), so Resend
-- holds whichever landed last: what it holds is unknown (news_unsettle). The contact this push made
-- or found is stored (never orphaned), with what the push surely did (news_note_push).
create function nett.news_mark_unsettled(
  p_id uuid, p_contact_id text, p_contact_email_hash text, p_now timestamptz, p_claimed_state text,
  p_confirmed boolean, p_claimed_epoch bigint
) returns void
language plpgsql set search_path = '' as $$
declare
  v_current boolean;
begin
  v_current := nett.news_store_contact(p_id, p_contact_id, p_contact_email_hash);
  perform nett.news_unsettle(p_id, p_now);
  -- A confirmation is about the contact the push reached: counted only when that is the current one.
  perform nett.news_note_push(p_id, p_claimed_epoch, p_now, p_claimed_state,
                              p_confirmed and (v_current or p_contact_id is null));
end $$;

-- A push's news is about the address it pushed (p_address_hash): every subscriber but p_except that
-- has that address now (a footer subscription the pushing row merged into, a new subscriber for a
-- deleted account's address, a footer row for an address the account moved off) is left unknown and
-- due, after the 2-minute settle when the push may still land (not p_definite), and with a doubt when
-- it was a withdrawal's (its unsubscribe may land on their contact). The contact this push found or
-- made is stored on the first of them (p_store). A confirmation by another row's push says nothing in
-- their epochs: not counted. Returns how many were told. Rows are locked in id order.
create function nett.news_tell_address_holders(
  p_except uuid, p_address_hash text, p_contact_id text, p_contact_email_hash text, p_now timestamptz,
  p_claimed_state text, p_definite boolean, p_reported_at timestamptz, p_store boolean
) returns integer
language plpgsql set search_path = '' as $$
declare
  v_holder uuid;
  v_count integer := 0;
begin
  if p_address_hash is null then
    return 0;
  end if;
  for v_holder in
    select s.id from nett.news_subscribers s left join auth.users u on u.id = s.owner_id
    where s.id is distinct from p_except
      and (s.email_hash = p_address_hash or (u.email is not null and nett.news_email_hash(u.email) = p_address_hash))
    order by s.id
    for update of s
  loop
    if not p_definite then
      update nett.news_subscribers set settle_until = greatest(settle_until, p_reported_at + interval '2 minutes')
      where id = v_holder;
    end if;
    perform nett.news_mark_unsettled(
      v_holder,
      case when p_store and v_count = 0 then p_contact_id end,
      case when p_store and v_count = 0 then p_contact_email_hash end,
      p_now, p_claimed_state, false, null);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- A push reported for a subscriber that is gone: whoever has its address now hears it
-- (news_tell_address_holders, the contact stored there). With no one, an account that went has the
-- contact this push made queued for deletion (D-191), and, when the push may have changed Resend
-- after the account's own deletion queued its address, the address again, 2 minutes after this
-- report (its request may still be landing): 'gone_queued'. Else 'gone'.
create function nett.news_report_gone(
  p_owner uuid, p_contact_id text, p_contact_email_hash text, p_address text, p_now timestamptz,
  p_claimed_state text, p_definite boolean, p_confirmed boolean, p_reported_at timestamptz
) returns text
language plpgsql set search_path = '' as $$
begin
  if nett.news_tell_address_holders(null, nett.news_email_hash(p_address), p_contact_id, p_contact_email_hash,
                                    p_now, p_claimed_state, p_definite, p_reported_at, true) > 0 then
    return 'gone';
  end if;
  if p_owner is null then
    return 'gone';
  end if;
  if p_contact_id is not null then
    perform nett.queue_deletion_followup('resend_contact', p_owner::text || ':' || p_contact_id, p_now);
  end if;
  if not p_definite and p_address is not null then
    perform nett.queue_deletion_followup('resend_contact', p_owner::text || ':' || lower(p_address),
                                         p_reported_at + interval '2 minutes');
  end if;
  return case when p_contact_id is not null or (not p_definite and p_address is not null)
              then 'gone_queued' else 'gone' end;
end $$;

-- A push's definite success (the sync's contract, docs/email.md): Resend surely holds p_synced_state
-- and p_synced_properties for revision p_revision, with p_contact_id the address's contact (null:
-- none) and p_other_contacts the other contacts left (those another subscriber holds are dropped).
-- A change made meanwhile stays due.
--
-- Not settled ('stale') when another push reported after this one was claimed (the epoch moved):
-- every report moves the epoch, so only the first report since a claim is recorded as what Resend
-- holds. Every push that reported before that claim had landed before it, and every push still on
-- its way reports later, finds the epoch moved, and leaves the row unknown and due (news_mark_unsettled).
-- Nor when a deletion may have removed the contact this push found (tombstoned): unknown again, and
-- the next push makes a new one. When the subscriber is gone (the account was deleted while the sync
-- ran), news_report_gone: whoever holds the address now is left unknown, else the contact the sync
-- made is queued for deletion like the trigger's (D-191): 'gone_queued'.
-- Returns 'synced', 'stale', 'gone_queued' or 'gone'.
create function nett.news_finish_sync(
  p_id uuid, p_revision bigint, p_contact_id text, p_contact_email_hash text, p_owner uuid, p_now timestamptz,
  p_synced_state text, p_synced_properties jsonb, p_claimed_epoch bigint, p_claimed_state text,
  p_other_contacts text[], p_address text, p_confirmed boolean
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_epoch bigint;
begin
  select sync_epoch into v_epoch from nett.news_subscribers where id = p_id for update;
  if not found then
    return nett.news_report_gone(p_owner, p_contact_id, p_contact_email_hash, p_address, p_now,
                                 p_claimed_state, true, p_confirmed, p_now);
  end if;
  if v_epoch is distinct from p_claimed_epoch
     or (p_contact_id is not null and nett.news_contact_tombstoned(p_contact_id)) then
    perform nett.news_mark_unsettled(p_id, p_contact_id, p_contact_email_hash, p_now, p_claimed_state, p_confirmed,
                                     p_claimed_epoch);
    -- The row may have moved off the pushed address meanwhile: whoever has it now hears too.
    perform nett.news_tell_address_holders(p_id, nett.news_email_hash(p_address), null, null, p_now, p_claimed_state, true, p_now,
                                           false);
    return 'stale';
  end if;
  update nett.news_subscribers set
    sync_epoch = sync_epoch + 1,
    synced_revision = least(p_revision, revision),
    synced_state = p_synced_state,
    synced_properties = p_synced_properties,
    resend_contact_id = p_contact_id,
    contact_email_hash = case when p_contact_id is null then null else p_contact_email_hash end,
    other_contacts = nett.news_contacts_without(coalesce(p_other_contacts, '{}'), p_contact_id),
    other_addresses = '{}',
    checked_contacts = '{}',
    checked_at = null,
    settle_until = null,
    settled_at = p_now,
    confirmed_at = case when resend_contact_id is distinct from p_contact_id then null else confirmed_at end,
    confirmed_epoch = case when resend_contact_id is distinct from p_contact_id then null else confirmed_epoch end,
    sync_attempts = 0,
    sync_error = null,
    next_sync_at = case when revision > p_revision then p_now else next_sync_at end
  where id = p_id;
  perform nett.news_note_push(p_id, p_claimed_epoch, p_now, p_claimed_state, p_confirmed);
  perform nett.news_keep_contact(p_contact_id);
  return 'synced';
end $$;

-- The sync did not finish: Resend failed (p_error, counted) or the job's budget stopped it mid-call
-- (p_error null, not counted). It is a report like a finish: the epoch moves. Only a definite failure
-- (p_definite: Resend refused before the push changed anything) leaves what Resend holds known; any
-- other may have landed, so it is unknown and the next push is a full push by address (the sync's
-- contract, docs/email.md), and what it surely did is noted (news_note_push). A contact the push
-- learned before it failed is stored (p_contact_id), so a deletion reaches it. When another
-- push reported since this one was claimed, unknown and due at once; otherwise due at p_next_at.
create function nett.news_fail_sync(
  p_id uuid, p_next_at timestamptz, p_error text, p_claimed_epoch bigint, p_now timestamptz,
  p_definite boolean, p_claimed_state text, p_contact_id text, p_contact_email_hash text,
  p_owner uuid, p_address text, p_confirmed boolean, p_reported_at timestamptz
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_epoch bigint;
  v_current boolean;
begin
  select sync_epoch into v_epoch from nett.news_subscribers where id = p_id for update;
  if not found then
    perform nett.news_report_gone(p_owner, p_contact_id, p_contact_email_hash, p_address, p_now,
                                  p_claimed_state, p_definite, p_confirmed, p_reported_at);
    return;
  end if;
  if not p_definite then
    -- Its last request may still be finishing at Resend: no push is claimed until it surely has,
    -- 2 minutes after the report (p_reported_at: the clock then, after every call it sent).
    update nett.news_subscribers set settle_until = greatest(settle_until, p_reported_at + interval '2 minutes')
    where id = p_id;
  end if;
  -- The row may have moved off the pushed address meanwhile: whoever has it now hears too.
  perform nett.news_tell_address_holders(p_id, nett.news_email_hash(p_address), null, null, p_now, p_claimed_state, p_definite,
                                         p_reported_at, false);
  if v_epoch is distinct from p_claimed_epoch then
    perform nett.news_mark_unsettled(p_id, p_contact_id, p_contact_email_hash, p_now, p_claimed_state, p_confirmed,
                                     p_claimed_epoch);
    return;
  end if;
  v_current := nett.news_store_contact(p_id, p_contact_id, p_contact_email_hash);
  update nett.news_subscribers
  set sync_epoch = sync_epoch + 1,
      synced_state = case when p_definite then synced_state end,
      synced_properties = case when p_definite then synced_properties end,
      sync_attempts = sync_attempts + case when p_error is null then 0 else 1 end,
      sync_error = coalesce(p_error, sync_error),
      next_sync_at = greatest(p_next_at, coalesce(settle_until, '-infinity'))
  where id = p_id;
  if not p_definite then
    perform nett.news_note_push(p_id, p_claimed_epoch, p_now, p_claimed_state,
                                p_confirmed and (v_current or p_contact_id is null));
  end if;
end $$;

-- Whether another subscriber (any but p_except) holds this Resend contact now: a deletion then leaves
-- it alone (D-191), as it is that subscriber's.
create function nett.news_contact_held(p_contact_id text, p_except uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from nett.news_subscribers where resend_contact_id = p_contact_id and id is distinct from p_except
  )
$$;

-- Whether a live subscriber has this address now (a footer row, or an account whose address it is):
-- a deletion by address then leaves its contact alone (D-191).
create function nett.news_address_held(p_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from nett.news_subscribers where email_hash = nett.news_email_hash(p_email))
      or exists (select 1 from nett.news_subscribers s join auth.users u on u.id = s.owner_id
                 where lower(u.email) = lower(p_email))
$$;

-- A deletion is about to remove p_contact_id at Resend (D-191): written first, so a push that finds
-- or made it meanwhile does not settle on it. p_subscriber: the subscriber whose own push removes it
-- (null: an account deletion's follow-up).
create function nett.news_tombstone_contact(p_contact_id text, p_now timestamptz, p_subscriber uuid) returns void
language sql security definer set search_path = '' as $$
  insert into nett.news_contact_tombstones (contact_id, at, subscriber_id) values (p_contact_id, p_now, p_subscriber)
  on conflict (contact_id) do update set at = excluded.at,
    subscriber_id = coalesce(excluded.subscriber_id, nett.news_contact_tombstones.subscriber_id)
$$;

-- A deletion removed p_contact_id at Resend (or tried: it may land late). Every other subscriber that
-- stored it in the meantime (its push found the contact by address between the deletion's check and
-- the delete) is left unknown and due, so its next push makes a new contact. Rows are locked in id
-- order. Returns how many.
create function nett.news_contact_deleted(p_contact_id text, p_now timestamptz, p_except uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_count integer := 0;
begin
  for v_id in
    select id from nett.news_subscribers
    where resend_contact_id = p_contact_id and id is distinct from p_except
    order by id for update
  loop
    update nett.news_subscribers set resend_contact_id = null, contact_email_hash = null where id = v_id;
    perform nett.news_unsettle(v_id, p_now);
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
  delete from nett.news_contact_tombstones where at < p_now - interval '30 days';
  delete from nett.news_address_withdrawals where at < p_now - interval '1 year';
  -- A footer address goes an hour after a definite success that still stands (no push of it can
  -- still be in flight), once the welcome is done or the subscriber withdrew.
  update nett.news_subscribers set email = null
  where email_hash is not null and email is not null
    and synced_state is not null and synced_revision = revision and settled_at < p_now - interval '1 hour'
    and (state = 'withdrawn' or (resend_contact_id is not null and welcome_due_at is null));
  delete from nett.news_daily where day < nett.news_day(p_now - interval '90 days');
  return v_pending;
end $$;

revoke all on function nett.news_email_hash(text), nett.news_change_applies(text, timestamptz, text, timestamptz),
  nett.news_day(timestamptz), nett.news_count_event(text, timestamptz),
  nett.news_unsettle(uuid, timestamptz), nett.news_contacts_without(text[], text),
  nett.news_new_subscriber(uuid, text, text, timestamptz),
  nett.news_record(uuid, text, text, text, text, timestamptz, boolean), nett.news_adopt_footer(uuid),
  nett.news_readdressed(uuid, text, text, timestamptz), nett.news_on_auth_user(), nett.news_on_auth_user_deleted(),
  nett.news_on_subscriber_deleted(), nett.news_account_for(text), nett.news_account_properties(uuid),
  nett.news_keep_contact(text), nett.news_store_contact(uuid, text, text),
  nett.news_mark_unsettled(uuid, text, text, timestamptz, text, boolean, bigint),
  nett.news_note_push(uuid, bigint, timestamptz, text, boolean),
  nett.news_report_gone(uuid, text, text, text, timestamptz, text, boolean, boolean, timestamptz),
  nett.news_tell_address_holders(uuid, text, text, text, timestamptz, text, boolean, timestamptz, boolean),
  nett.news_record_my_consent(boolean, text, text, timestamptz),
  nett.news_reserve_send(text, timestamptz, integer),
  nett.news_release_send(text, timestamptz), nett.news_sent_on(timestamptz),
  nett.news_begin_signup(text, text, text, text, text, timestamptz, timestamptz, integer, integer, integer),
  nett.news_abandon_signup(uuid, boolean, timestamptz), nett.news_confirm(text, timestamptz),
  nett.news_withdraw(uuid, timestamptz),
  nett.news_apply_event(text, text, text, text[], timestamptz, timestamptz),
  nett.news_claim_sync(timestamptz, integer, uuid),
  nett.news_finish_sync(uuid, bigint, text, text, uuid, timestamptz, text, jsonb, bigint, text, text[], text, boolean),
  nett.news_mark_property_changes(timestamptz, integer),
  nett.news_resend_unsubscribed(uuid, timestamptz),
  nett.news_fail_sync(uuid, timestamptz, text, bigint, timestamptz, boolean, text, text, text, uuid, text, boolean, timestamptz),
  nett.news_contact_held(text, uuid), nett.news_address_held(text),
  nett.news_contact_tombstoned(text), nett.news_tombstone_contact(text, timestamptz, uuid),
  nett.news_contact_deleted(text, timestamptz, uuid),
  nett.news_claim_welcome(timestamptz, integer), nett.news_welcome_still_due(uuid),
  nett.news_finish_welcome(uuid, boolean, timestamptz), nett.news_defer_welcome(uuid, timestamptz, boolean),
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
  nett.news_finish_sync(uuid, bigint, text, text, uuid, timestamptz, text, jsonb, bigint, text, text[], text, boolean),
  nett.news_mark_property_changes(timestamptz, integer),
  nett.news_resend_unsubscribed(uuid, timestamptz),
  nett.news_fail_sync(uuid, timestamptz, text, bigint, timestamptz, boolean, text, text, text, uuid, text, boolean, timestamptz),
  nett.news_contact_held(text, uuid), nett.news_address_held(text),
  nett.news_contact_tombstoned(text), nett.news_tombstone_contact(text, timestamptz, uuid),
  nett.news_contact_deleted(text, timestamptz, uuid),
  nett.news_claim_welcome(timestamptz, integer), nett.news_welcome_still_due(uuid),
  nett.news_finish_welcome(uuid, boolean, timestamptz), nett.news_defer_welcome(uuid, timestamptz, boolean),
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
