-- Planning: one pay cycle per income transaction (ARCHITECTURE.md §5.8 "Income landing").
-- onTransactionsPosted already serialises per owner (advisory lock) and skips transactions that
-- opened a cycle; this makes the database refuse a second cycle for the same income outright,
-- so an engine retry or a concurrent SMS + statement import can never double-open a payday.
-- Also serves the "has this transaction opened a cycle" lookup.
create unique index pay_cycles_income_txn_uq
  on nett.pay_cycles (owner_id, income_transaction_id)
  where income_transaction_id is not null;
