-- D-131, docs/learned-formats.md §3.4 and §6: learned statement formats.
--
-- nett.learned_formats holds a person's templates: layout only (labels, column positions, the date
-- format), never a value from a file. Owner-only RLS and composite (owner_id, id) keys (D-003).
-- Start over wipes it (nett.wipe_owner_rows takes every owner table that
-- nett.workspace_kept_tables() does not list); account deletion cascades it from auth.users.
--
-- Learning a statement layout is an AI call of its own kind, 'statement_format' (so its spend is
-- attributable in the project-wide reservations): the same log, reservation, spend cap
-- and latch as every call (ai_calls, nett.ai_reserve_budget, nett.ai_settle_call), and its own rate,
-- counted like Explain's (calls in flight included, across Start over).

create table nett.learned_formats (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('statement')),
  -- sha256 of the normalised header (statements): one active template per layout.
  layout_key text not null check (layout_key ~ '^[0-9a-f]{64}$'),
  bank_code text not null check (char_length(bank_code) between 1 and 40),
  -- The account it was learned for. Its institution names a later file's bank; it never routes a
  -- file (a file that names no account is held for the person to choose one).
  account_id uuid,
  template jsonb not null
    check (jsonb_typeof(template) = 'object' and octet_length(template::text) <= 16384),
  template_schema integer not null check (template_schema between 1 and 1000),
  status text not null check (status in ('active', 'rejected', 'retired')),
  -- The validation rule a rejected template failed on the file it was learned from.
  failure text check (failure ~ '^[a-z_]{1,40}$'),
  call_id uuid,
  prompt_version text not null check (char_length(prompt_version) between 1 and 40),
  uses integer not null default 0 check (uses >= 0),
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  retired_at timestamptz,
  unique (owner_id, id),
  foreign key (owner_id, account_id) references nett.accounts (owner_id, id) on delete set null (account_id),
  foreign key (owner_id, call_id) references nett.ai_calls (owner_id, id) on delete set null (call_id),
  constraint learned_formats_rejected_has_failure check ((status = 'rejected') = (failure is not null)),
  constraint learned_formats_retired_has_time check ((status = 'retired') = (retired_at is not null))
);
create unique index learned_formats_active_key on nett.learned_formats (owner_id, kind, layout_key)
  where status = 'active';
create index learned_formats_owner_idx on nett.learned_formats (owner_id, kind, status, created_at);

alter table nett.learned_formats enable row level security;
alter table nett.learned_formats force row level security;
create policy owner_select on nett.learned_formats for select to authenticated
  using (owner_id = (select auth.uid()));
create policy owner_insert on nett.learned_formats for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy owner_update on nett.learned_formats for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
-- A refusal that kept its layout for the person's answer is replaced by one that keeps none once
-- answered or after its answer window (formats/templates.ts strip): only rejected rows go.
create policy owner_delete_rejected on nett.learned_formats for delete to authenticated
  using (owner_id = (select auth.uid()) and status = 'rejected');
grant all on nett.learned_formats to service_role;
-- A template is never edited: code reads it, counts its uses, and retires it for a new one.
grant select, insert, delete on nett.learned_formats to authenticated;
grant update (status, uses, last_used_at, retired_at) on nett.learned_formats to authenticated;

-- The 'statement_format' kind, wherever a call's kind is checked.
alter table nett.ai_calls drop constraint ai_calls_kind_check;
alter table nett.ai_calls add constraint ai_calls_kind_check
  check (kind in ('category', 'explanation', 'statement_format'));
alter table nett.ai_daily_stats drop constraint ai_daily_stats_kind_check;
alter table nett.ai_daily_stats add constraint ai_daily_stats_kind_check
  check (kind in ('category', 'explanation', 'statement_format'));
alter table nett.ai_budget_reservations drop constraint ai_budget_reservations_kind_check;
alter table nett.ai_budget_reservations add constraint ai_budget_reservations_kind_check
  check (kind in ('category', 'explanation', 'statement_format'));

create index ai_budget_format_recent_idx on nett.ai_budget_reservations (admitted_at)
  where kind = 'statement_format';

-- The learning rate's anchor: the offset-th newest learning call since p_since, the owner's log and
-- the project-wide reservations together (a Start over cannot reset the count), as Explain's.
create function nett.ai_format_rate_anchor(p_since timestamptz, p_offset integer) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select recent.started_at from (
    select c.id, c.started_at from nett.ai_calls c
      where c.owner_id = auth.uid() and c.kind = 'statement_format' and c.started_at > p_since
    union
    select r.call_id, r.admitted_at from nett.ai_budget_reservations r
      where r.kind = 'statement_format' and r.admitted_at > p_since
        and r.owner_proof = nett.ai_budget_owner_proof(r.call_id, auth.uid())
  ) recent order by recent.started_at desc offset greatest(p_offset, 0) limit 1
$$;
revoke all on function nett.ai_format_rate_anchor(timestamptz, integer) from public, anon;
grant execute on function nett.ai_format_rate_anchor(timestamptz, integer) to authenticated;
