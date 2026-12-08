-- D-124: the launch attempt outlives owner rows and expiring spend reservations.
alter table nett.ai_settings add column launch_smoke_admitted boolean not null default false;

-- Keep the reviewed global limit logic behind the public admission function.
alter function nett.ai_reserve_budget(uuid, bigint) rename to ai_reserve_budget_locked;
revoke all on function nett.ai_reserve_budget_locked(uuid, bigint)
  from public, anon, authenticated, service_role;

create function nett.ai_reserve_budget(p_id uuid, p_max_micro_usd bigint, p_consent_version text default null)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
  v_launch boolean := p_id = 'd7dfd86e-8774-4d97-a1f1-24a03fd172d3'::uuid;
  v_refusal text;
begin
  if v_owner is null then
    raise exception 'nett.ai_reserve_budget: no signed-in owner' using errcode = '42501';
  end if;
  if v_launch and
    (current_setting('request.jwt.claims', true)::jsonb ->> 'nett_actor') is distinct from 'system' then
    return 'off';
  end if;
  -- Re-read the current choice and hold it through admission. If an update or reset
  -- already has the profile, refuse now rather than wait while holding question locks.
  -- The old two-argument call has no disclosure version and therefore refuses safely.
  perform 1 from nett.profiles p
    where p.owner_id = v_owner and p.ai_enabled and not p.is_demo
      and p.ai_consent_version = p_consent_version and p.ai_consent_at is not null
    for share skip locked;
  if not found then
    return 'off';
  end if;

  v_refusal := nett.ai_reserve_budget_locked(p_id, p_max_micro_usd);
  if v_refusal is null and v_launch then
    -- The budget function already holds the settings row. A duplicate raises and rolls
    -- back the reservation in the same statement, even after the original was pruned.
    update nett.ai_settings set launch_smoke_admitted = true where id and not launch_smoke_admitted;
    if not found then
      raise exception 'the launch smoke attempt was already consumed' using errcode = '23505';
    end if;
  end if;
  return v_refusal;
end $$;
revoke all on function nett.ai_reserve_budget(uuid, bigint, text) from public, anon;
grant execute on function nett.ai_reserve_budget(uuid, bigint, text) to authenticated, service_role;

-- Hard deletion locks Auth before cascading to the ledger and AI rows. The category
-- worker takes the same parent lock before taking any payment or question lock.
create function nett.ai_lock_category_owner() returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  if (current_setting('request.jwt.claims', true)::jsonb ->> 'nett_actor') is distinct from 'system' then
    return false;
  end if;
  perform 1 from auth.users u where u.id = auth.uid() for key share skip locked;
  return found;
end $$;
revoke all on function nett.ai_lock_category_owner() from public, anon;
grant execute on function nett.ai_lock_category_owner() to authenticated;
