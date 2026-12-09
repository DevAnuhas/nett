-- D-132, docs/learned-formats.md §3.3, §8.2: learned SMS wordings and the senders they come from.
--
-- learned_formats takes SMS templates too (kind 'sms'): per sender, the wording with typed slots,
-- never a message. nett.sms_senders is the person's own word that a sender is their bank's, for a
-- bank Nett has no plug-in for: only then are that sender's texts stored (D-048 still drops every
-- other sender unstored). Both are owner tables: Start over wipes them, deletion cascades.
--
-- Learning an SMS wording is an AI call of its own kind, 'sms_format', so its spend stays apart
-- from statements'; the learning rate counts both kinds together.

alter table nett.learned_formats drop constraint learned_formats_kind_check;
alter table nett.learned_formats add constraint learned_formats_kind_check check (kind in ('statement', 'sms'));

create table nett.sms_senders (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- The sender in normalizeSender's one form (core sender.ts): a number with its country code, or a
  -- name or short code. A number vouches only here, as the person's own word (D-132 on D-048).
  sender text not null check (sender ~ '^(\+[0-9]{6,15}|[A-Z0-9_]{2,32})$'),
  account_id uuid not null,
  created_at timestamptz not null default now(),
  unique (owner_id, id),
  unique (owner_id, sender),
  foreign key (owner_id, account_id) references nett.accounts (owner_id, id) on delete cascade
);

alter table nett.sms_senders enable row level security;
alter table nett.sms_senders force row level security;
create policy owner_select on nett.sms_senders for select to authenticated
  using (owner_id = (select auth.uid()));
create policy owner_insert on nett.sms_senders for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy owner_delete on nett.sms_senders for delete to authenticated
  using (owner_id = (select auth.uid()));
grant all on nett.sms_senders to service_role;
grant select, insert, delete on nett.sms_senders to authenticated;

-- The 'sms_format' kind, wherever a call's kind is checked.
alter table nett.ai_calls drop constraint ai_calls_kind_check;
alter table nett.ai_calls add constraint ai_calls_kind_check
  check (kind in ('category', 'explanation', 'statement_format', 'sms_format'));
alter table nett.ai_daily_stats drop constraint ai_daily_stats_kind_check;
alter table nett.ai_daily_stats add constraint ai_daily_stats_kind_check
  check (kind in ('category', 'explanation', 'statement_format', 'sms_format'));
alter table nett.ai_budget_reservations drop constraint ai_budget_reservations_kind_check;
alter table nett.ai_budget_reservations add constraint ai_budget_reservations_kind_check
  check (kind in ('category', 'explanation', 'statement_format', 'sms_format'));

drop index nett.ai_budget_format_recent_idx;
create index ai_budget_format_recent_idx on nett.ai_budget_reservations (admitted_at)
  where kind in ('statement_format', 'sms_format');

-- The learning rate's anchor counts statements and SMS together (one rate, two kinds).
create or replace function nett.ai_format_rate_anchor(p_since timestamptz, p_offset integer) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select recent.started_at from (
    select c.id, c.started_at from nett.ai_calls c
      where c.owner_id = auth.uid() and c.kind in ('statement_format', 'sms_format')
        and c.started_at > p_since
    union
    select r.call_id, r.admitted_at from nett.ai_budget_reservations r
      where r.kind in ('statement_format', 'sms_format') and r.admitted_at > p_since
        and r.owner_proof = nett.ai_budget_owner_proof(r.call_id, auth.uid())
  ) recent order by recent.started_at desc offset greatest(p_offset, 0) limit 1
$$;

-- Capture health counts each phone's security drops from a bound sender (D-132): only those audit
-- rows are indexed, so the count stays cheap however many messages a phone sends.
create index audit_ingest_security_idx on nett.audit_log (owner_id, actor_id)
  where actor_type = 'device' and action = 'ingest.sms' and detail->>'outcome' = 'security';
