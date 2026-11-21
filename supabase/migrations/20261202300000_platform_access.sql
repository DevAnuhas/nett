-- Platform access helpers (ARCHITECTURE.md §8): OAuth grant resolution, the caller's own email,
-- and push subscription hand-over between users of one browser. Owner: platform builder.

-- OAuth 2.1 access tokens are verified in the MCP function (issuer, audience, expiry, client_id);
-- this resolves the user's Nett grant for that client. Called by server code before it opens an
-- RLS-scoped transaction, like the device/agent token resolvers. Not callable by clients.
create or replace function nett.resolve_oauth_grant(p_owner uuid, p_client_id text)
returns table (grant_id uuid, client_name text, scope nett.token_scope)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  update nett.oauth_grants g set last_used_at = now()
  where g.owner_id = p_owner and g.client_id = p_client_id and g.revoked_at is null
  returning g.id, g.client_name, g.scope;
end $$;
revoke all on function nett.resolve_oauth_grant(uuid, text) from public, anon, authenticated;
grant execute on function nett.resolve_oauth_grant(uuid, text) to service_role;

-- The signed-in user's own email for the profile view. `authenticated` cannot read auth.users;
-- this returns exactly one value and only for auth.uid().
create or replace function nett.my_email() returns text
language sql stable security definer set search_path = '' as $$
  select u.email::text from auth.users u where u.id = (select auth.uid());
$$;
revoke all on function nett.my_email() from public, anon;
grant execute on function nett.my_email() to authenticated;

-- A push endpoint belongs to one browser. When another user signs in on that browser and
-- subscribes, the endpoint must move to them, or the previous user's notifications would keep
-- arriving there. RLS cannot express "take over a row you cannot see", hence security definer.
-- Only ever writes rows for auth.uid(); the endpoint is an unguessable capability URL.
create or replace function nett.claim_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_user_agent text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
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
