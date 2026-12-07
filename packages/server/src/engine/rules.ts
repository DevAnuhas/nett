/** Rules on the server: create, apply to waiting transactions, undo, read models (§6.2-6.3). */
import { actionFits, ruleMatches, ruleSummary } from '@nett/core/rules/index.ts';
import type { RuleDraft } from '@nett/core/rules/index.ts';
import type { Rule } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { one } from '../db.ts';
import type { RuleView } from '../contracts.ts';
import { ruleFromRow } from './context.ts';
import type { RuleDbRow } from './context.ts';
import { placeCurrencies } from './places.ts';
import type { Places } from './places.ts';
import { closeQuestions } from '../questions-store.ts';
import { loadSnapshots, reclassify, subjectOf } from './reclassify.ts';
import { jsonValue, toInstantOrNull, toMinor } from './rows.ts';
import { bumpRuleHits } from './write.ts';

/** Kinds of questions a classification answers (a rule can settle them). */
export const CLASSIFY_KINDS = ['categorize', 'transfer_or_spend'] as const;

export interface NewRule extends RuleDraft {
  amountMinMinor?: number | null;
  amountMaxMinor?: number | null;
  createdVia: 'answer' | 'manual' | 'agent' | 'seed';
  sourceQuestionId?: string | null;
  /** The question group an answer taught it from (undo reopens every member). */
  sourceGroupKey?: string | null;
}

export async function insertRule(ctx: Ctx, rule: NewRule): Promise<Rule> {
  const row = one(
    await ctx.tx<RuleDbRow[]>`
      insert into nett.rules (account_id, match_field, match_op, pattern, direction, amount_min_minor, amount_max_minor,
                              action, created_via, authored_by_owner, source_question_id, source_group_key)
      values (${rule.accountId}, ${rule.matchField}, ${rule.matchOp}, ${rule.pattern}, ${rule.direction},
              ${rule.amountMinMinor ?? null}, ${rule.amountMaxMinor ?? null}, ${ctx.tx.json(jsonValue(rule.action))},
              ${rule.createdVia}, ${ctx.actor.type === 'web' && (rule.createdVia === 'answer' || rule.createdVia === 'manual')},
              ${rule.sourceQuestionId ?? null}, ${rule.sourceGroupKey ?? null})
      returning id, account_id, match_field, match_op, pattern, direction, amount_min_minor, amount_max_minor, action, active, created_at`,
  );
  return ruleFromRow(row);
}

/**
 * Applies a rule to transactions waiting for a classification: those with an open classify
 * question, plus (when `includeUnclassified`) any still on Uncategorised / Unidentified.
 * Each one is reclassified (or tagged), stamped with the rule and its questions auto-resolve.
 */
export async function applyRuleToWaiting(
  ctx: Ctx,
  places: Places,
  rule: Rule,
  opts: { excludeTransactionIds?: readonly string[]; includeUnclassified: boolean },
): Promise<{ transactionIds: string[]; questionIds: string[] }> {
  const exclude = opts.excludeTransactionIds ?? [];
  const candidates = await ctx.tx<{ id: string }[]>`
    select distinct t.id from nett.transactions t
    where t.state <> 'void' and not (t.id = any(${[...exclude]}::uuid[]))
      and (exists (select 1 from nett.questions q where q.transaction_id = t.id and q.status = 'open'
                     and q.kind = any(${[...CLASSIFY_KINDS]}::text[]))
           or (${opts.includeUnclassified} and exists (
                 select 1 from nett.ledger_lines l join nett.accounts a on a.id = l.account_id
                 where l.transaction_id = t.id and a.system_role in ('uncategorised', 'unidentified'))))`;
  const snapshots = await loadSnapshots(
    ctx,
    places,
    candidates.map((c) => c.id),
  );
  // A transfer rule leaves a payment in another currency waiting (actionFits): it stays a question.
  const currencies = placeCurrencies(places);
  const matched = [...snapshots.values()].filter((t) => {
    const subject = subjectOf(t);
    return ruleMatches(rule, subject) && actionFits(rule.action, subject, currencies);
  });
  const { action } = rule;
  const ids = matched.map((t) => t.id);
  if (action.type === 'tag') {
    if (ids.length > 0) {
      await ctx.tx`update nett.transactions set project_id = ${action.projectId} where id = any(${ids}::uuid[])`;
    }
  } else {
    for (const txn of matched) {
      // oxlint-disable-next-line no-await-in-loop -- each reclassification reads and rewrites its own lines
      await reclassify(ctx, places, txn, { action, ruleId: rule.id, confidence: 95, classifiedVia: 'rule' });
    }
  }
  const questionIds =
    action.type === 'tag'
      ? []
      : await closeQuestions(ctx, { transactionIds: ids, kinds: CLASSIFY_KINDS }, 'auto_resolved');
  await bumpRuleHits(
    ctx,
    ids.map(() => rule.id),
  );
  return { transactionIds: ids, questionIds };
}

/** Display names for summaries: places and projects. */
export async function nameMap(ctx: Ctx, places: Places): Promise<Map<string, string>> {
  const projects = await ctx.tx<{ id: string; name: string }[]>`select id, name from nett.projects`;
  return new Map([
    ...places.list.map((p) => [p.id, p.name] as const),
    ...projects.map((p) => [p.id, p.name] as const),
  ]);
}

interface RuleViewRow extends RuleDbRow {
  hit_count: number;
  last_hit_at: Date | null;
  created_via: RuleView['createdVia'];
  undone_at: Date | null;
}

export const RULE_VIEW_COLUMNS = `id, account_id, match_field, match_op, pattern, direction, amount_min_minor, amount_max_minor,
  action, active, created_at, hit_count, last_hit_at, created_via, undone_at`;

export function ruleView(row: RuleViewRow, names: ReadonlyMap<string, string>): RuleView {
  const rule = ruleFromRow(row);
  return {
    id: rule.id,
    summary: ruleSummary(rule, names),
    accountId: rule.accountId,
    matchField: rule.matchField,
    matchOp: rule.matchOp,
    pattern: rule.pattern,
    direction: rule.direction,
    action: rule.action,
    hitCount: toMinor(row.hit_count),
    lastHitAt: toInstantOrNull(row.last_hit_at),
    active: rule.active,
    createdVia: row.created_via,
    createdAt: rule.createdAt,
    undoneAt: toInstantOrNull(row.undone_at),
  };
}

export async function loadRuleViews(
  ctx: Ctx,
  places: Places,
  where: { id?: string } = {},
): Promise<RuleView[]> {
  const rows = await ctx.tx.unsafe<RuleViewRow[]>(
    `select ${RULE_VIEW_COLUMNS} from nett.rules where ($1::uuid is null or id = $1::uuid)
     order by active desc, created_at desc, id`,
    [where.id ?? null],
  );
  const names = await nameMap(ctx, places);
  return rows.map((r) => ruleView(r, names));
}
