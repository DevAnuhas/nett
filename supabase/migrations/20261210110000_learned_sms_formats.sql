-- D-131, docs/learned-formats.md §3.3, §8.2: learned SMS wordings and the senders they come from.
--
-- learned_formats takes SMS templates too (kind 'sms'): per sender, the wording with typed slots,
-- never a message. nett.sms_senders is the person's own word that a sender id is their bank's,
-- for a bank Nett has no plug-in for: only then are that sender's texts stored (D-048 still drops
-- every other sender unstored). Both are owner tables: Start over wipes them, deletion cascades.

alter table nett.learned_formats drop constraint learned_formats_kind_check;
alter table nett.learned_formats add constraint learned_formats_kind_check check (kind in ('statement', 'sms'));

create table nett.sms_senders (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- A bank's alphanumeric sender id, upper-case. Never a phone number: those never vouch (D-048).
  sender text not null
    check (sender ~ '^[A-Z0-9][A-Z0-9 ._-]{1,31}$' and sender ~ '[A-Z]'),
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
