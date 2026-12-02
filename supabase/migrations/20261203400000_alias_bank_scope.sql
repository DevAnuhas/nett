-- Routing aliases are unique per bank, not per owner (found by the acceptance journeys).
--
-- Card endings and account suffixes are only 4 digits: two accounts at different banks can share
-- them (ComBank 8000000001 and Sampath 100000000001 both end in 0001). Routing already scopes by
-- the parser's bank (engine/routing.ts), so the only thing stopping the second account was the
-- owner-wide unique constraint. Payee patterns name people/places, not bank accounts, and stay
-- unique per owner.

alter table nett.account_aliases add column bank_code text;

update nett.account_aliases al
set bank_code = a.bank_code
from nett.accounts a
where a.id = al.account_id;

-- Keep the denormalised bank in step with the place (set on insert / when the place changes).
create or replace function nett.account_aliases_bank() returns trigger
language plpgsql set search_path = '' as $$
begin
  select a.bank_code into new.bank_code from nett.accounts a where a.id = new.account_id;
  return new;
end $$;
create trigger account_aliases_bank before insert or update of account_id on nett.account_aliases
  for each row execute function nett.account_aliases_bank();

create or replace function nett.accounts_bank_to_aliases() returns trigger
language plpgsql set search_path = '' as $$
begin
  update nett.account_aliases set bank_code = new.bank_code where account_id = new.id;
  return null;
end $$;
create trigger accounts_bank_to_aliases after update of bank_code on nett.accounts
  for each row when (old.bank_code is distinct from new.bank_code)
  execute function nett.accounts_bank_to_aliases();

alter table nett.account_aliases drop constraint account_aliases_owner_id_kind_value_key;
create unique index account_aliases_scope_uq on nett.account_aliases
  (owner_id, kind, value, (case when kind = 'payee_pattern' then '' else coalesce(bank_code, '') end));
