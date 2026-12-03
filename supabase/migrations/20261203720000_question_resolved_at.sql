-- When each question left 'open' (design review 2, D-049 as amended): review progress counts the
-- groups of the current backlog from how many questions of each group were open over time, so it
-- needs the moment a question was resolved, however it was resolved (answered, dismissed,
-- auto_resolved by a rule, superseded). A trigger stamps it, so no code path can forget, and a
-- check keeps it in step with the status.
--
-- Questions resolved before this migration get answered_at, or created_at when there is none
-- (auto_resolved and superseded never set answered_at): they count as resolved the moment they were
-- raised, which only shortens groups from before this migration, never stretches a backlog.
alter table nett.questions add column resolved_at timestamptz;
update nett.questions set resolved_at = coalesce(answered_at, created_at) where status <> 'open';
alter table nett.questions add constraint questions_resolved_at_status
  check ((status = 'open') = (resolved_at is null));

create or replace function nett.questions_stamp_resolved() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'open' then
    new.resolved_at := null;
  elsif tg_op = 'INSERT' then
    new.resolved_at := coalesce(new.resolved_at, now());
  elsif old.status = 'open' then
    new.resolved_at := coalesce(new.resolved_at, now());
  end if;
  return new;
end $$;

create trigger questions_stamp_resolved before insert or update of status on nett.questions
  for each row execute function nett.questions_stamp_resolved();
