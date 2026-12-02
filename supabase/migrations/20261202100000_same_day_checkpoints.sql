-- Same-day continuation (security/money review): an export taken in the evening adds rows on the
-- day the place is already verified to, so one place can hold several checkpoints for one date.
-- The newest is the verified balance: latest_checkpoints orders by (as_of, created_at).
--
-- created_at is the insert's clock time, not the transaction start: imports of one place are
-- serialized by an advisory lock (imports.ts), so a later import always stamps a later time even
-- when its transaction began first.
alter table nett.checkpoints drop constraint checkpoints_account_id_as_of_key;
alter table nett.checkpoints alter column created_at set default clock_timestamp();
create index checkpoints_latest_idx on nett.checkpoints (account_id, as_of desc, created_at desc);

create or replace view nett.latest_checkpoints with (security_invoker = true) as
select distinct on (account_id) owner_id, account_id, as_of, balance_minor, currency, import_id, created_at
from nett.checkpoints
order by account_id, as_of desc, created_at desc, id desc;
