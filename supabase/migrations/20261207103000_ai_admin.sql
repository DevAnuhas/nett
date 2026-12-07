-- D-124: operator access is limited to global controls and aggregate counts. No owner identifiers,
-- source descriptors or proposals are in any result. Only operators can see or change settings.
create function nett.ai_stat_model(p_model text) returns text
language sql immutable set search_path = '' as $$
  select case when p_model = 'gpt-6-luna' then p_model else 'other' end
$$;
create function nett.ai_stat_prompt(p_prompt text) returns text
language sql immutable set search_path = '' as $$
  select case when p_prompt ~ '^(explain|category)-[0-9]{1,5}$' then p_prompt else 'other' end
$$;

-- Only approved dimensions and numeric counters survive account deletion or Start over.
create function nett.ai_rollup_call(c nett.ai_calls) returns void
language sql set search_path = '' as $$
  insert into nett.ai_daily_stats as s (
    day, kind, model, prompt_version, calls, ok, timeouts, outages, invalid_outputs,
    input_tokens, output_tokens, cost_micro_usd
  )
  select nett.ai_spend_day((c).started_at), (c).kind, nett.ai_stat_model((c).model), nett.ai_stat_prompt((c).prompt_version),
    1, ((c).outcome = 'ok')::int, ((c).outcome = 'timeout')::int, ((c).outcome = 'outage')::int,
    ((c).outcome = 'invalid_output')::int, (c).input_tokens, (c).output_tokens, (c).cost_micro_usd
  where (c).error_code is distinct from 'in_flight'
  on conflict on constraint ai_daily_stats_key do update set
    calls = s.calls + excluded.calls, ok = s.ok + excluded.ok,
    timeouts = s.timeouts + excluded.timeouts, outages = s.outages + excluded.outages,
    invalid_outputs = s.invalid_outputs + excluded.invalid_outputs,
    input_tokens = s.input_tokens + excluded.input_tokens,
    output_tokens = s.output_tokens + excluded.output_tokens,
    cost_micro_usd = s.cost_micro_usd + excluded.cost_micro_usd
$$;

create function nett.ai_rollup_decision(d nett.ai_decisions, p_new boolean, p_corrected boolean) returns void
language sql set search_path = '' as $$
  insert into nett.ai_daily_stats as s (
    day, kind, model, prompt_version, threshold_version, auto_filed, asked, unavailable, corrected
  )
  select nett.ai_spend_day((d).created_at), 'category',
    case when c.id is null then 'none' else nett.ai_stat_model(c.model) end,
    case when c.id is null then 'none' else nett.ai_stat_prompt(c.prompt_version) end,
    case when (d).threshold_version ~ '^category-[0-9]{1,5}$' then (d).threshold_version else 'other' end,
    (p_new and (d).outcome = 'auto_filed')::int, (p_new and (d).outcome = 'asked')::int,
    (p_new and (d).outcome = 'unavailable')::int, p_corrected::int
  from (select 1) a left join nett.ai_calls c on c.id = (d).call_id and c.owner_id = (d).owner_id
  on conflict on constraint ai_daily_stats_key do update set
    auto_filed = s.auto_filed + excluded.auto_filed, asked = s.asked + excluded.asked,
    unavailable = s.unavailable + excluded.unavailable, corrected = s.corrected + excluded.corrected
$$;

do $$
begin
  perform nett.ai_rollup_call(c) from nett.ai_calls c where c.error_code is distinct from 'in_flight';
  perform nett.ai_rollup_decision(d, true, d.corrected_at is not null) from nett.ai_decisions d;
end $$;

create function nett.ai_track_call() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or old.error_code = 'in_flight' then
    perform nett.ai_rollup_call(new);
  end if;
  return null;
end $$;

create function nett.ai_track_decision() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform nett.ai_rollup_decision(new, true, new.corrected_at is not null);
  elsif old.corrected_at is null and new.corrected_at is not null then
    perform nett.ai_rollup_decision(new, false, true);
  end if;
  return null;
end $$;

create trigger ai_track_call after insert or update of error_code on nett.ai_calls
for each row execute function nett.ai_track_call();

-- The reservation survives the owner's call log. Count abandoned or removed calls exactly once,
-- after settling the reservation. An existing settled owner row already ran ai_track_call.
create function nett.ai_track_reserved_settlement() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.settled_at is not null or new.settled_at is null or exists (
    select 1 from nett.ai_calls c where c.id = new.call_id and c.error_code is distinct from 'in_flight'
  ) then
    return null;
  end if;
  insert into nett.ai_daily_stats as s (
    day, kind, model, prompt_version, calls, ok, timeouts, outages, invalid_outputs, cost_micro_usd
  ) values (new.day, new.kind, new.model, new.prompt_version, 1,
    (new.settled_outcome = 'ok')::int, (new.settled_outcome = 'timeout')::int,
    (new.settled_outcome = 'outage')::int, (new.settled_outcome = 'invalid_output')::int,
    new.settled_cost_micro_usd)
  on conflict on constraint ai_daily_stats_key do update set
    calls = s.calls + excluded.calls, ok = s.ok + excluded.ok, timeouts = s.timeouts + excluded.timeouts,
    outages = s.outages + excluded.outages, invalid_outputs = s.invalid_outputs + excluded.invalid_outputs,
    cost_micro_usd = s.cost_micro_usd + excluded.cost_micro_usd;
  return null;
end $$;
create trigger ai_track_reserved_settlement after update of settled_at on nett.ai_budget_reservations
for each row execute function nett.ai_track_reserved_settlement();
create trigger ai_track_decision after insert or update of corrected_at on nett.ai_decisions
for each row execute function nett.ai_track_decision();
revoke all on function nett.ai_stat_model(text), nett.ai_stat_prompt(text), nett.ai_track_call(),
  nett.ai_track_decision(), nett.ai_track_reserved_settlement(), nett.ai_rollup_call(nett.ai_calls),
  nett.ai_rollup_decision(nett.ai_decisions, boolean, boolean) from public, anon, authenticated;

create or replace function nett.admin_ai_snapshot()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := nett.ai_spend_day(now());
  v_since timestamptz := ((v_today - 6)::timestamp at time zone 'Asia/Colombo');
  v_result jsonb;
begin
  if not nett.is_admin() then
    raise exception 'AI administrator required' using errcode = '42501';
  end if;
  with settings as (
    select s.global_enabled, s.disabled_reason, s.daily_cap_micro_usd, coalesce(d.cost_micro_usd, 0) as today_micro_usd
    from nett.ai_settings s left join nett.ai_spend_daily d on d.day = v_today where s.id
  ), calls as (
    select id, kind, nett.ai_spend_day(started_at) as day, outcome, latency_ms, cost_micro_usd,
      case when model = 'gpt-6-luna' then model else 'other' end as model,
      case when prompt_version ~ '^(explain|category)-[0-9]{1,5}$' then prompt_version else 'other' end as prompt_version,
      case
        when error_code in ('timeout', 'network', 'off', 'cap', 'outage', 'invalid_output', 'invalid_decision') then error_code
        when error_code in ('timeout_estimated_cost', 'network_estimated_cost') then error_code
        when error_code ~ '^http_[1-5][0-9]{2}$' then error_code
        when error_code is not null then 'other'
      end as error
    from nett.ai_calls where started_at >= v_since and error_code is distinct from 'in_flight'
  ), live_latency as (
    select day, kind, model, prompt_version,
      round(percentile_cont(0.50) within group (order by latency_ms))::int as p50_ms,
      round(percentile_cont(0.95) within group (order by latency_ms))::int as p95_ms
    from calls group by day, kind, model, prompt_version
  ), call_metrics as (
    select s.day, s.kind, s.model, s.prompt_version, s.calls, s.timeouts, s.outages, s.invalid_outputs,
      s.cost_micro_usd, l.p50_ms, l.p95_ms
    from nett.ai_daily_stats s left join live_latency l using (day, kind, model, prompt_version)
    where s.day >= v_today - 6 and s.threshold_version is null
  ), decision_metrics as (
    select day, model, prompt_version, threshold_version, auto_filed, asked, unavailable, corrected
    from nett.ai_daily_stats where day >= v_today - 6 and threshold_version is not null
  ), failures as (
    select day, 'call' as source, error, count(*) from calls where error is not null group by day, error
    union all
    select nett.ai_spend_day(coalesce(settled_at, created_at)) as day, 'job' as source,
      case when last_error in ('off', 'cap', 'outage', 'timeout') then last_error else 'other' end as error,
      count(*)
    from nett.ai_jobs where state = 'failed' and coalesce(settled_at, created_at) >= v_since group by 1, 3
  )
  select jsonb_build_object(
    'settings', (select to_jsonb(settings) from settings),
    'calls', coalesce((select jsonb_agg(to_jsonb(c) order by c.day desc, c.kind, c.model, c.prompt_version) from call_metrics c), '[]'::jsonb),
    'decisions', coalesce((select jsonb_agg(to_jsonb(d) order by d.day desc, d.model, d.prompt_version, d.threshold_version) from decision_metrics d), '[]'::jsonb),
    'failures', coalesce((select jsonb_agg(to_jsonb(f) order by f.day desc, f.source, f.error) from failures f), '[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

create or replace function nett.admin_ai_settings(p_enabled boolean, p_cap_micro_usd bigint)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  v_day date := nett.ai_spend_day(now());
  v_settings nett.ai_settings;
  v_spent bigint;
  v_reserved bigint;
  v_cap bigint;
  v_reason text;
begin
  if not nett.is_admin() then
    raise exception 'AI administrator required' using errcode = '42501';
  end if;
  if p_cap_micro_usd is not null and p_cap_micro_usd not between 0 and 5000000 then
    raise exception 'AI cap outside the authorized range' using errcode = '22023';
  end if;
  select * into strict v_settings from nett.ai_settings where id for update;
  v_cap := coalesce(p_cap_micro_usd, v_settings.daily_cap_micro_usd);
  select coalesce(sum(d.cost_micro_usd), 0) into v_spent from nett.ai_spend_daily d where d.day = v_day;
  select coalesce(sum(r.ceiling_micro_usd), 0) into v_reserved
    from nett.ai_budget_reservations r where r.day = v_day and r.settled_at is null;
  if p_enabled and v_spent + v_reserved >= v_cap then
    return false;
  end if;
  v_reason := case
    when p_enabled = false then 'manual'
    when p_enabled then null
    when v_settings.disabled_reason is not null then v_settings.disabled_reason
    when v_spent >= v_cap then 'cap'
  end;
  update nett.ai_settings
    set global_enabled = v_reason is null, daily_cap_micro_usd = v_cap,
        disabled_reason = v_reason, cap_reenables_next_day = false,
        disabled_at = case when v_reason is null then null
          when v_reason = v_settings.disabled_reason then v_settings.disabled_at else now() end,
        updated_at = now(), updated_by = auth.uid()
    where id;
  return true;
end $$;

create or replace function nett.ai_notify_cap()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.disabled_reason = 'cap' and old.disabled_reason is distinct from 'cap' then
    insert into nett.notifications (owner_id, kind, title, body, url, dedupe_key)
    select a.user_id, 'alert', 'Nett AI reached its cap',
           'AI is paused. Review the spend and re-enable it in the admin panel.', '/admin',
           'ai-cap:' || extract(epoch from new.disabled_at)::text
    from nett.admins a
    on conflict (owner_id, dedupe_key) where dedupe_key is not null do nothing;
  end if;
  return new;
end $$;

create trigger ai_notify_cap after update on nett.ai_settings
for each row execute function nett.ai_notify_cap();

revoke all on function nett.admin_ai_snapshot() from public, anon;
revoke all on function nett.admin_ai_settings(boolean, bigint) from public, anon;
revoke all on function nett.ai_notify_cap() from public, anon, authenticated;
grant execute on function nett.admin_ai_snapshot(), nett.admin_ai_settings(boolean, bigint) to authenticated, service_role;
