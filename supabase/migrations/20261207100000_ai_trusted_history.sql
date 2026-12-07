-- D-124: record trusted template authorship and backfill classifications with recorded evidence.
-- Preserve updated_at: it is part of outstanding entry Undo tickets (D-070).
begin;

alter table nett.shared_bill_templates
  add column authored_by_owner boolean not null default false;

alter table nett.rules add column authored_by_owner boolean not null default false;

-- Before actor-aware rule creation, both web and agent answers could be stamped 'answer'. The
-- source question identifies the actor only when its link still identifies this very rule.
update nett.rules r
   set created_via = 'agent'
  from nett.questions q
 where r.created_via = 'answer' and (q.owner_id, q.id) = (r.owner_id, r.source_question_id)
   and q.created_rule_id = r.id and q.answered_via in ('agent_token', 'oauth');

update nett.rules r set authored_by_owner = true
 where r.created_via = 'manual' or (r.created_via = 'answer' and exists (
   select 1 from nett.questions q where (q.owner_id, q.id) = (r.owner_id, r.source_question_id)
     and q.created_rule_id = r.id and q.answered_via = 'web'
 ));

alter table nett.transactions disable trigger transactions_touch;

update nett.transactions t
   set classified_via = 'rule'
  from nett.rules r
 where t.classified_via = 'unknown'
   and t.merchant is not null and t.state <> 'void'
   and (r.owner_id, r.id) = (t.owner_id, t.rule_id)
   and r.authored_by_owner;

-- Count a legacy category answer only when the latest recorded actor answered as a person,
-- the stored action is a category, and that category is still on the entire non-money side.
with latest as (
  select distinct on (owner_id, transaction_id) owner_id, transaction_id, answered_via,
         coalesce(answer->'custom', (
           select option.value->'action' from jsonb_array_elements(options) as option(value)
           where option.value->>'id' = q.answer->>'optionId' limit 1
         )) as action
  from nett.questions q
  where transaction_id is not null and answered_at is not null
    and kind in ('categorize', 'transfer_or_spend', 'person_overpaid')
  order by owner_id, transaction_id, answered_at desc, id desc
)
update nett.transactions t
   set classified_via = 'answer'
  from latest q
 where (t.owner_id, t.id) = (q.owner_id, q.transaction_id)
   and t.classified_via = 'unknown' and t.merchant is not null and t.state <> 'void'
   and q.answered_via = 'web' and q.action->>'type' = 'categorize'
   and exists (
     select 1 from nett.ledger_lines l join nett.accounts a on (a.owner_id, a.id) = (l.owner_id, l.account_id)
     where (l.owner_id, l.transaction_id) = (t.owner_id, t.id)
       and a.kind = 'expense' and a.system_role is null and a.id::text = q.action->>'categoryId'
   )
   and not exists (
     select 1 from nett.ledger_lines l join nett.accounts a on (a.owner_id, a.id) = (l.owner_id, l.account_id)
     where (l.owner_id, l.transaction_id) = (t.owner_id, t.id)
       and a.kind not in ('bank', 'credit_card', 'cash', 'wallet')
       and a.system_role is distinct from 'unassigned_payment'
       and a.id::text is distinct from q.action->>'categoryId'
   );

alter table nett.transactions enable trigger transactions_touch;
commit;
