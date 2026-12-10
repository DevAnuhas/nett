-- Test databases only (scripts/test-db.sh, CI's test-db job), applied after the migrations.
-- The bare Postgres image's auth.users predates GoTrue's email_confirmed_at, which the news consent
-- record reads (an opt-in counts only for a confirmed address, docs/email.md, D-176). GoTrue adds it
-- on a real stack, where this does nothing.
alter table auth.users add column if not exists email_confirmed_at timestamptz;
