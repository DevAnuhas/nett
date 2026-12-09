-- Safe to spend counts only spending money (D-129). An account the plan saves into stops counting
-- unless the person chose otherwise, so remember when the person set the switch themselves.
alter table nett.accounts add column spendable_chosen boolean not null default false;
comment on column nett.accounts.spendable_chosen is
  'The person set is_spendable themselves; making the account the savings destination then leaves it alone';

-- Switches off the account each plan saves into (savings on) unless the person set its switch, and
-- records each one in that person's activity (system.spending_money_off). p_owner null means every
-- owner: the migration below runs it once like that; tests run it for their own users. D-129 has
-- the query that reverses it from these records.
create function nett.stop_counting_savings_destinations(p_owner uuid) returns integer
language sql set search_path = '' as $$
  with flipped as (
    update nett.accounts a set is_spendable = false
    from nett.plan_settings p
    where p.owner_id = a.owner_id
      and p.savings_to_account_id = a.id
      and p.savings_mode <> 'none'
      and a.is_spendable
      and not a.spendable_chosen
      and (p_owner is null or a.owner_id = p_owner)
    returning a.owner_id, a.id, a.name
  ), logged as (
    insert into nett.audit_log (owner_id, actor_type, action, target_type, target_id, outcome, detail)
    select owner_id, 'system', 'system.spending_money_off', 'account', id::text, 'ok',
           jsonb_build_object('account', name, 'reason', 'savings_destination')
    from flipped
    returning 1
  )
  select count(*)::integer from logged;
$$;
-- Only the admin role runs it (with no owner it rewrites everyone's accounts): no app or API role.
-- Migrations apply as supabase_admin, so postgres (what DB tests connect as) needs it granted, as
-- call_app and schedule_jobs do (20261202300003).
revoke all on function nett.stop_counting_savings_destinations(uuid)
  from public, anon, authenticated, service_role;
grant execute on function nett.stop_counting_savings_destinations(uuid) to postgres;

-- Under RLS the switch-off would match no rows and say nothing: refuse to run without a role that
-- bypasses it (CI applies migrations as supabase_admin, hosted Supabase as postgres; both do).
do $$
begin
  if not (select rolsuper or rolbypassrls from pg_roles where rolname = current_user) then
    raise exception 'stop_counting_savings_destinations needs a role that bypasses RLS';
  end if;
end $$;

select nett.stop_counting_savings_destinations(null);
