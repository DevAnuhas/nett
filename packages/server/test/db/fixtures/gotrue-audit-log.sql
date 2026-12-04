-- Test databases only (scripts/test-db.sh, CI's test-db job), applied after the migrations.
-- The bare Postgres image creates auth.audit_log_entries without the ip_address column GoTrue's own
-- migrations add; this gives it that column, shaped as GoTrue's, so the deletion tests write
-- real-shaped rows (account-deletion.ts purges them). On a real stack the column exists already.
alter table auth.audit_log_entries add column if not exists ip_address varchar(64) not null default '';
