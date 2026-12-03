-- Question groups (contracts-5 §A, docs/DECISIONS.md): open "what was it?" questions group by the
-- subject a rule derived from their answer would match, so one answer files the whole group.
--
-- questions.group_key is questionGroupKey (packages/core/src/rules/derive.ts) of the transaction's
-- rule subject, kept in step by the engine whenever a transaction is posted or changes (the
-- statement row confirming an SMS estimate can change the subject). SQL cannot reproduce the key
-- (text normalisation lives in TypeScript), so open questions raised before this migration are
-- keyed by scripts/backfill-question-groups.ts, run once after deploy; it is idempotent.
alter table nett.questions add column group_key text;
alter table nett.questions add constraint questions_group_key_length
  check (group_key is null or char_length(group_key) between 3 and 300);
create index questions_open_group_idx on nett.questions (owner_id, group_key, created_at)
  where status = 'open' and group_key is not null;
create index questions_grouped_created_idx on nett.questions (owner_id, created_at)
  where group_key is not null;

-- The group a rule was taught from (null for a rule from a single answer). Undo of such a rule puts
-- every member back to review, the one whose question carried the answer included.
alter table nett.rules add column source_group_key text;
alter table nett.rules add constraint rules_source_group_key_length
  check (source_group_key is null or char_length(source_group_key) between 3 and 300);
