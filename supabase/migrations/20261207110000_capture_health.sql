-- Bank SMS health uses existing owner-scoped originals and test events. The admin side has
-- an aggregate-only projection and deliberately omits device IDs and original records.
create index audit_capture_test_idx on nett.audit_log (owner_id, actor_id, at desc)
where actor_type = 'device' and action = 'ingest.test' and outcome = 'ok';

create or replace function nett.admin_capture_formats(p_as_of timestamptz)
returns table(day date, bank text, shape text, messages bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not nett.is_admin() then
    raise exception 'Capture administrator required' using errcode = '42501';
  end if;
  return query
    select (o.created_at at time zone 'Asia/Colombo')::date,
      case when o.parse->>'parser' in ('combank', 'sampath') then o.parse->>'parser' else 'other' end,
      case when o.parse->>'captureShape' in ('amount', 'amount_date', 'date', 'unlabelled')
           then o.parse->>'captureShape' else 'unlabelled' end,
      count(*)
    from nett.originals o
    where o.created_at between p_as_of - interval '7 days' and p_as_of and o.kind = 'sms'
      and o.status = 'ignored' and o.parse->>'result' = 'unrecognised'
    group by 1, 2, 3 order by 1 desc, 2, 3;
end $$;

revoke all on function nett.admin_capture_formats(timestamptz) from public, anon;
grant execute on function nett.admin_capture_formats(timestamptz) to authenticated, service_role;
