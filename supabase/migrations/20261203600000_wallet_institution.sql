-- UI run 5 (contracts §B, D-050): a wallet names its provider (Dialog Genie, FriMi, PayPal) the way a
-- bank account or card names its bank. Which codes are valid is the institutions registry's call
-- (packages/core/src/institutions.ts, checked in createAccount / updateAccount); the database only
-- keeps providers off places that cannot have one.
alter table nett.accounts drop constraint accounts_bank_code_only_for_statement_accounts;
alter table nett.accounts add constraint accounts_bank_code_only_for_statement_accounts
  check (bank_code is null or kind in ('bank', 'credit_card', 'wallet'));
