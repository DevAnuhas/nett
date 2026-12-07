-- Owner decisions about potential repeating charges. Confirming has no ledger write or scheduled charge.
create table nett.recurring_charges (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  series_key text not null check (series_key ~ '^[0-9a-f]{64}$'),
  merchant_key text not null check (char_length(merchant_key) between 1 and 200),
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null,
  cadence text not null check (cadence in ('weekly', 'monthly', 'quarterly', 'yearly')),
  evidence jsonb not null check (jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) between 3 and 5),
  status text not null check (status in ('confirmed', 'dismissed')),
  decided_at timestamptz not null default now(),
  primary key (owner_id, series_key)
);
alter table nett.recurring_charges enable row level security;
alter table nett.recurring_charges force row level security;
create policy recurring_owner_read on nett.recurring_charges for select to authenticated using (owner_id = (select auth.uid()));
create policy recurring_owner_insert on nett.recurring_charges for insert to authenticated with check (owner_id = (select auth.uid()));
create policy recurring_owner_update on nett.recurring_charges for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
grant select, insert, update on nett.recurring_charges to authenticated;
grant all on nett.recurring_charges to service_role;

create index recurring_confirmed_purchases on nett.transactions (owner_id, purchase_date desc)
where kind = 'purchase' and state = 'confirmed' and posted_date is not null and merchant is not null;
