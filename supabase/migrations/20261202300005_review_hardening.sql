-- Security review follow-ups (platform builder): an atomic ingest rate counter, a claim lease so
-- the push dispatcher can send outside any transaction, and limits on push subscriptions.

-- Ingest rate limit (ARCHITECTURE.md §8.2): one row per device and minute, bumped with
-- `insert … on conflict do update … returning calls` before the call runs. Concurrent requests
-- serialise on the row, so each sees a distinct count and a burst cannot slip past the limit.
create table nett.ingest_rate (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  device_id uuid not null,
  minute timestamptz not null check (minute = date_trunc('minute', minute)),
  calls integer not null default 1 check (calls > 0),
  primary key (device_id, minute),
  foreign key (owner_id, device_id) references nett.devices (owner_id, id) on delete cascade
);
create index ingest_rate_owner_idx on nett.ingest_rate (owner_id);

alter table nett.ingest_rate enable row level security;
alter table nett.ingest_rate force row level security;
create policy owner_select on nett.ingest_rate for select to authenticated
  using (owner_id = (select auth.uid()));
create policy owner_insert on nett.ingest_rate for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy owner_update on nett.ingest_rate for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy owner_delete on nett.ingest_rate for delete to authenticated
  using (owner_id = (select auth.uid()));
grant select, insert, update, delete on nett.ingest_rate to authenticated;
grant all on nett.ingest_rate to service_role;

-- Push dispatch (ARCHITECTURE.md §8.4): a short transaction claims unsent rows by setting a lease,
-- the pushes go out with no transaction open, and a second transaction settles each row. A row
-- whose lease ran out (a dispatcher that died mid-send) can be claimed again.
alter table nett.notifications add column claimed_until timestamptz;

-- Push subscriptions: at most 10 per user, none for the shared demo workspace. The owner's profile
-- row is locked first so concurrent subscribes cannot both pass the count. Which hosts are push
-- services is checked by the server before this runs (access.ts).
create or replace function nett.claim_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_user_agent text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  demo boolean;
  sub_id uuid;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_endpoint is null or p_endpoint !~ '^https://' or length(p_endpoint) > 1000
     or p_p256dh is null or length(p_p256dh) not between 16 and 200
     or p_auth is null or length(p_auth) not between 8 and 100
     or (p_user_agent is not null and length(p_user_agent) > 300) then
    raise exception 'invalid push subscription' using errcode = '22023';
  end if;
  select p.is_demo into demo from nett.profiles p where p.owner_id = me for update;
  if demo is distinct from false then
    raise exception 'push notifications are not available for this workspace' using errcode = '42501';
  end if;
  if not exists (select 1 from nett.push_subscriptions s where s.endpoint = p_endpoint and s.owner_id = me)
     and (select count(*) from nett.push_subscriptions s where s.owner_id = me) >= 10 then
    raise exception 'too many push subscriptions' using errcode = '54000';
  end if;
  delete from nett.push_subscriptions where endpoint = p_endpoint and owner_id <> me;
  insert into nett.push_subscriptions (owner_id, endpoint, p256dh, auth, user_agent)
  values (me, p_endpoint, p_p256dh, p_auth, p_user_agent)
  on conflict (endpoint) do update
    set p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent,
        failure_count = 0
  returning id into sub_id;
  return sub_id;
end $$;
revoke all on function nett.claim_push_subscription(text, text, text, text) from public, anon;
grant execute on function nett.claim_push_subscription(text, text, text, text) to authenticated;
