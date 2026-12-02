-- Deleting an account with ledger data failed (found by the acceptance journeys' cleanup).
--
-- Deleting from auth.users cascades into nett.* as the table owner, but the *deferred* balance
-- check (ledger_lines_balanced) fires at COMMIT as the committing role. When Supabase Auth deletes
-- a user that role is supabase_auth_admin, which has no access to schema nett, so the commit failed
-- and the Admin API answered 500. The trigger wrappers now run as their owner; the helper they call
-- keeps no grants, so nobody can call it directly to probe other users' transaction ids.

create or replace function nett.ledger_lines_balanced_trg() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform nett.assert_txn_balanced(new.transaction_id);
  elsif tg_op = 'UPDATE' then
    perform nett.assert_txn_balanced(new.transaction_id);
    if old.transaction_id is distinct from new.transaction_id then
      perform nett.assert_txn_balanced(old.transaction_id);
    end if;
  else
    perform nett.assert_txn_balanced(old.transaction_id);
  end if;
  return null;
end $$;

create or replace function nett.transactions_balanced_trg() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform nett.assert_txn_balanced(new.id);
  return null;
end $$;

revoke all on function nett.assert_txn_balanced(uuid) from public, anon, authenticated;
revoke all on function nett.ledger_lines_balanced_trg() from public, anon, authenticated;
revoke all on function nett.transactions_balanced_trg() from public, anon, authenticated;
