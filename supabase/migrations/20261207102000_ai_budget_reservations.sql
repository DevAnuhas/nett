-- D-124: reserve the published worst-case cost before a live call, across all owners.
-- An uncertain outcome keeps the maximum reserved cost. A crashed call holds its same-day slot.
-- Admission is project-wide. An owner reset or account deletion must not free a billable slot.
-- No payload or owner id is retained here. The proof ties a random call id to its original owner.
create table nett.ai_budget_reservations (
  call_id uuid primary key,
  owner_proof bytea not null,
  day date not null,
  kind text not null check (kind in ('category', 'explanation')),
  model text not null check (model in ('gpt-6-luna', 'other')),
  prompt_version text not null check (prompt_version ~ '^(explain|category)-[0-9]{1,5}$' or prompt_version = 'other'),
  admitted_at timestamptz not null,
  day_limit_micro_usd bigint not null check (day_limit_micro_usd between 1 and 5000000),
  ceiling_micro_usd bigint not null check (ceiling_micro_usd between 1 and 265000),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  settled_cost_micro_usd bigint check (settled_cost_micro_usd between 0 and 100000000),
  settled_outcome text check (settled_outcome in ('ok', 'timeout', 'outage', 'invalid_output')),
  check ((settled_at is null) = (settled_cost_micro_usd is null)
    and (settled_at is null) = (settled_outcome is null))
);
alter table nett.ai_budget_reservations enable row level security;
alter table nett.ai_budget_reservations force row level security;
revoke all on nett.ai_budget_reservations from public, anon, authenticated;
grant all on nett.ai_budget_reservations to service_role;
create index ai_budget_open_day_idx on nett.ai_budget_reservations (day) where settled_at is null;
create index ai_budget_explain_recent_idx on nett.ai_budget_reservations (admitted_at)
where kind = 'explanation';

create function nett.ai_budget_owner_proof(p_id uuid, p_owner uuid)
returns bytea language sql immutable strict set search_path = '' as $$
  select sha256(convert_to(p_id::text || ':' || p_owner::text, 'UTF8'))
$$;
revoke all on function nett.ai_budget_owner_proof(uuid, uuid) from public, anon, authenticated;

-- Include calls whose owner log was reset, without storing a raw owner ID in the project table.
-- UNION uses the unique call ID to count a surviving log row and its reservation only once.
create function nett.ai_explain_rate_anchor(p_since timestamptz, p_offset integer) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select recent.started_at from (
    select c.id, c.started_at from nett.ai_calls c
      where c.owner_id = auth.uid() and c.kind = 'explanation' and c.started_at > p_since
    union
    select r.call_id, r.admitted_at from nett.ai_budget_reservations r
      where r.kind = 'explanation' and r.admitted_at > p_since
        and r.owner_proof = nett.ai_budget_owner_proof(r.call_id, auth.uid())
  ) recent order by recent.started_at desc offset greatest(p_offset, 0) limit 1
$$;
revoke all on function nett.ai_explain_rate_anchor(timestamptz, integer) from public, anon;
grant execute on function nett.ai_explain_rate_anchor(timestamptz, integer) to authenticated;

create or replace function nett.ai_reserve_budget(p_id uuid, p_max_micro_usd bigint)
returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_day date;
  v_call nett.ai_calls;
  v_settings nett.ai_settings;
  v_spent bigint;
  v_reserved bigint;
begin
  if auth.uid() is null then
    raise exception 'nett.ai_reserve_budget: no signed-in owner' using errcode = '42501';
  end if;
  if p_max_micro_usd is null or p_max_micro_usd < 1 or p_max_micro_usd > 265000 then
    raise exception 'nett.ai_reserve_budget: cost bound is out of range' using errcode = '22023';
  end if;
  select * into v_call from nett.ai_calls c
    where c.id = p_id and c.owner_id = auth.uid() and c.error_code = 'in_flight'
    for update;
  if not found then
    return 'off';
  end if;
  select * into v_settings from nett.ai_settings where id for update;
  if not found or v_settings.disabled_reason = 'manual' then
    return 'off';
  end if;
  if not v_settings.global_enabled then
    return 'cap';
  end if;
  v_day := nett.ai_spend_day(clock_timestamp());
  select coalesce(sum(d.cost_micro_usd), 0) into v_spent
    from nett.ai_spend_daily d where d.day = v_day;
  if exists (select 1 from nett.ai_budget_reservations r where r.call_id = p_id) then
    return 'off';
  end if;
  select coalesce(sum(r.ceiling_micro_usd), 0) into v_reserved
    from nett.ai_budget_reservations r where r.day = v_day and r.settled_at is null;
  if v_spent + v_reserved + p_max_micro_usd > least(v_settings.daily_cap_micro_usd, 5000000) then
    return 'cap';
  end if;
  insert into nett.ai_budget_reservations (call_id, owner_proof, day, kind, model, prompt_version,
      admitted_at, day_limit_micro_usd, ceiling_micro_usd)
  values (p_id, nett.ai_budget_owner_proof(p_id, auth.uid()), v_day, v_call.kind,
          case when v_call.model = 'gpt-6-luna' then v_call.model else 'other' end,
          case when v_call.prompt_version ~ '^(explain|category)-[0-9]{1,5}$' then v_call.prompt_version else 'other' end,
          v_call.started_at,
          least(v_settings.daily_cap_micro_usd, 5000000), p_max_micro_usd);
  return null;
end $$;

create or replace function nett.ai_settle_call(
  p_id uuid, p_outcome text, p_latency_ms integer, p_input_tokens integer, p_output_tokens integer,
  p_cost_micro_usd bigint, p_error_code text, p_model text
)
returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_call nett.ai_calls;
  v_reservation nett.ai_budget_reservations;
  v_spent bigint;
  v_cost bigint := p_cost_micro_usd;
begin
  if auth.uid() is null then
    raise exception 'nett.ai_settle_call: no signed-in owner' using errcode = '42501';
  end if;
  if p_error_code = 'in_flight' then
    raise exception 'nett.ai_settle_call: a settled call cannot stay in flight' using errcode = '22023';
  end if;
  if p_cost_micro_usd is null or p_cost_micro_usd not between 0 and 100000000 then
    raise exception 'nett.ai_settle_call: cost out of range' using errcode = '22023';
  end if;
  select * into v_call from nett.ai_calls c
    where c.id = p_id and c.owner_id = auth.uid() and c.error_code = 'in_flight'
    for update;
  -- The call row can disappear during Start over or deletion. Its project-wide reservation survives.
  if exists (
    select 1 from nett.ai_budget_reservations r
    where r.call_id = p_id and r.owner_proof = nett.ai_budget_owner_proof(p_id, auth.uid())
  ) then
    perform 1 from nett.ai_settings where id for update;
    select * into v_reservation from nett.ai_budget_reservations r
      where r.call_id = p_id and r.settled_at is null for update;
    if not found then
      return false;
    end if;
  end if;
  if v_call.id is null and v_reservation.call_id is null then
    return false;
  end if;
  if v_reservation.call_id is not null and right(p_error_code, 15) = '_estimated_cost' then
    v_cost := greatest(v_cost, v_reservation.ceiling_micro_usd);
  end if;
  if v_call.id is not null then
    update nett.ai_calls
       set outcome = p_outcome, latency_ms = p_latency_ms, input_tokens = p_input_tokens,
           output_tokens = p_output_tokens, cost_micro_usd = v_cost, error_code = p_error_code,
           model = coalesce(p_model, v_call.model)
     where id = v_call.id;
  end if;
  if v_reservation.call_id is not null then
    update nett.ai_budget_reservations set settled_at = now(), settled_outcome = p_outcome,
      settled_cost_micro_usd = v_cost where call_id = v_reservation.call_id;
    insert into nett.ai_spend_daily as d (day, cost_micro_usd, calls)
    values (v_reservation.day, v_cost, 1)
    on conflict (day) do update set cost_micro_usd = d.cost_micro_usd + excluded.cost_micro_usd,
                                    calls = d.calls + 1
    returning cost_micro_usd into v_spent;
    update nett.ai_settings s
      set global_enabled = false, disabled_reason = 'cap', disabled_at = now(),
          updated_at = now(), updated_by = null
      where s.id and s.global_enabled
        and (v_cost > v_reservation.ceiling_micro_usd or
             v_spent >= least(v_reservation.day_limit_micro_usd, s.daily_cap_micro_usd));
  end if;
  return true;
end $$;

-- A process lost after admission has an unknown cost. After the deadline, book the ceiling once.
create function nett.ai_finalize_abandoned_budget(p_now timestamptz)
returns integer language plpgsql volatile security definer set search_path = '' as $$
declare
  v_calls integer;
  v_capped boolean;
begin
  perform 1 from nett.ai_settings where id for update;
  with abandoned as (
    update nett.ai_budget_reservations
      set settled_at = p_now, settled_cost_micro_usd = ceiling_micro_usd, settled_outcome = 'outage'
      where settled_at is null and created_at < p_now - interval '1 hour'
      returning day, ceiling_micro_usd, day_limit_micro_usd
  ), written as (
    insert into nett.ai_spend_daily as d (day, cost_micro_usd, calls)
    select a.day, sum(a.ceiling_micro_usd), count(*)::int from abandoned a group by a.day
    on conflict (day) do update
      set cost_micro_usd = d.cost_micro_usd + excluded.cost_micro_usd, calls = d.calls + excluded.calls
    returning day, cost_micro_usd
  )
  select (select count(*)::int from abandoned),
         exists (select 1 from written w join abandoned a on a.day = w.day
           cross join nett.ai_settings s where s.id
             and w.cost_micro_usd >= least(a.day_limit_micro_usd, s.daily_cap_micro_usd))
    into v_calls, v_capped;
  update nett.ai_settings s
    set global_enabled = false, disabled_reason = 'cap', disabled_at = p_now, updated_at = p_now, updated_by = null
    where id and s.global_enabled and v_capped;
  delete from nett.ai_budget_reservations
  where settled_at is not null and settled_at < p_now - interval '30 days';
  return v_calls;
end $$;
revoke all on function nett.ai_finalize_abandoned_budget(timestamptz) from public, anon, authenticated;
grant execute on function nett.ai_finalize_abandoned_budget(timestamptz) to nett_app, service_role;

revoke all on function nett.ai_reserve_budget(uuid, bigint) from public, anon;
revoke all on function nett.ai_settle_call(uuid, text, integer, integer, integer, bigint, text, text)
  from public, anon;
grant execute on function nett.ai_reserve_budget(uuid, bigint) to authenticated, service_role;
grant execute on function nett.ai_settle_call(uuid, text, integer, integer, integer, bigint, text, text)
  to authenticated, service_role;

-- Settlements must carry an admitted call. No released adapter uses the old unreserved writer.
drop function nett.ai_record_spend(bigint);
