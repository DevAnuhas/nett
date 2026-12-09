-- Safe to spend counts only spending money (D-129). An account the plan saves into stops counting
-- unless the person chose otherwise, so remember when the person set the switch themselves.
alter table nett.accounts add column spendable_chosen boolean not null default false;
comment on column nett.accounts.spendable_chosen is
  'The person set is_spendable themselves; making the account the savings destination then leaves it alone';

-- Today's savings destinations stop counting as spending money. No earlier choice was recorded to
-- tell a deliberate "on" apart, so the switch is how a person turns one back on.
update nett.accounts a
set is_spendable = false
from nett.plan_settings p
where p.owner_id = a.owner_id
  and p.savings_to_account_id = a.id
  and p.savings_mode <> 'none'
  and a.is_spendable;
