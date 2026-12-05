-- Test databases only (scripts/test-db.sh, CI's test-db job), applied after the migrations.
-- GoTrue creates auth.sessions when it starts; the bare Postgres image the DB tests run on has no
-- GoTrue, so this gives it the columns Nett reads (nett.session_is_active), shaped as GoTrue's.
-- On a real stack the table already exists and this does nothing.
create table if not exists auth.sessions (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz,
  updated_at timestamptz,
  not_after timestamptz
);
-- As the image grants auth.users: the DB tests run as postgres and set sessions up directly.
grant select, insert, update, delete on auth.sessions to postgres;
