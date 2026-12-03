/** listRules / addRule / undoRule (ARCHITECTURE.md §6.3). */
import { normalizePattern } from '@nett/core/rules/index.ts';
import type { Ctx } from '../db.ts';
import { maybeOne } from '../db.ts';
import type { AddRuleInput, RuleView, UndoRuleResult } from '../contracts.ts';
import { NettError } from '../errors.ts';
import { askAbout } from './fresh-questions.ts';
import { afterPosted } from './hooks.ts';
import { loadPlaces, loadProfile } from './places.ts';
import type { Places } from './places.ts';
import { loadSnapshots, unclassify, undoableLines, validateAction } from './reclassify.ts';
import { applyRuleToWaiting, insertRule, loadRuleViews } from './rules.ts';
import { isUuid } from './rows.ts';

export async function listRulesImpl(ctx: Ctx): Promise<RuleView[]> {
  return loadRuleViews(ctx, await loadPlaces(ctx));
}

/** The rule's place, action targets and amount range are the user's and make sense (not_found / invalid_input). */
async function validateRule(ctx: Ctx, places: Places, input: AddRuleInput): Promise<void> {
  const scoped =
    input.accountId === undefined || input.accountId === null ? null : places.get(input.accountId);
  const currency = scoped?.currency?.trim() ?? 'LKR';
  if (input.action.type === 'tag') {
    const [project] = await ctx.tx<
      { id: string }[]
    >`select id from nett.projects where id = ${isUuid(input.action.projectId) ? input.action.projectId : null}`;
    if (!project) throw new NettError('not_found', 'project not found');
  } else {
    validateAction(places, input.action, currency);
  }
  const min = input.amountMinMinor ?? null;
  const max = input.amountMaxMinor ?? null;
  if ((min !== null && min < 0) || (max !== null && max < 0) || (min !== null && max !== null && min > max)) {
    throw new NettError('invalid_input', 'invalid amount range');
  }
}

export async function addRuleImpl(ctx: Ctx, given: AddRuleInput): Promise<RuleView> {
  const pattern = normalizePattern(given.pattern);
  if (pattern.length < 2 || pattern.length > 120) {
    throw new NettError('invalid_input', 'the pattern must be 2-120 characters');
  }
  const input = { ...given, pattern };
  const places = await loadPlaces(ctx);
  await validateRule(ctx, places, input);
  const min = input.amountMinMinor ?? null;
  const max = input.amountMaxMinor ?? null;
  const rule = await insertRule(ctx, {
    accountId: input.accountId ?? null,
    matchField: input.matchField,
    matchOp: input.matchOp,
    pattern: input.pattern,
    direction: input.direction ?? 'any',
    action: input.action,
    amountMinMinor: min,
    amountMaxMinor: max,
    createdVia:
      input.createdVia ??
      (ctx.actor.type === 'agent_token' || ctx.actor.type === 'oauth' ? 'agent' : 'manual'),
  });
  if (input.applyToExisting !== false) {
    const applied = await applyRuleToWaiting(ctx, places, rule, { includeUnclassified: true });
    await afterPosted(ctx, applied.transactionIds);
  }
  const [view] = await loadRuleViews(ctx, places, { id: rule.id });
  if (!view) throw new Error('rule vanished');
  return view;
}

export async function undoRuleImpl(ctx: Ctx, ruleId: string): Promise<UndoRuleResult> {
  if (!isUuid(ruleId)) throw new NettError('not_found', 'rule not found');
  const row = maybeOne(
    await ctx.tx<
      {
        id: string;
        active: boolean;
        match_field: string;
        source_kind: string | null;
        source_txn: string | null;
        source_group_key: string | null;
      }[]
    >`
      select r.id, r.active, r.match_field, q.kind as source_kind, q.transaction_id as source_txn,
             r.source_group_key
      from nett.rules r left join nett.questions q on q.id = r.source_question_id
      where r.id = ${ruleId} for update of r`,
  );
  if (!row) throw new NettError('not_found', 'rule not found');
  if (!row.active) return { ruleId, revertedTransactionIds: [] };
  await ctx.tx`update nett.rules set active = false, undone_at = ${ctx.now} where id = ${ruleId}`;
  // The answer that created a rule stays answered, unless it was for a whole group: then every
  // member goes back, the one whose question carried the answer included.
  const keep = row.source_group_key === null ? row.source_txn : null;
  const filed = await ctx.tx<{ id: string }[]>`
    select id from nett.transactions where rule_id = ${ruleId} and state <> 'void'
      and (${keep}::uuid is null or id <> ${keep}::uuid)`;
  const [places, profile] = await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  const loaded = await loadSnapshots(
    ctx,
    places,
    filed.map((f) => f.id),
  );
  // A transfer the other place's statement already confirmed stays as it is (the bank says where
  // the money went); everything else the rule filed goes back to review.
  const snapshots = [...loaded.values()].filter((t) => undoableLines(t).length > 0);
  const asCategory =
    row.source_kind === 'categorize' || (row.source_kind === null && row.match_field === 'merchant');
  for (const txn of snapshots) {
    // oxlint-disable-next-line no-await-in-loop -- each transaction rewrites its own lines
    await unclassify(ctx, places, txn, asCategory ? 'uncategorised' : 'unidentified');
  }
  await askAbout(ctx, {
    places,
    profile,
    txns: snapshots,
    kind: asCategory ? 'categorize' : 'transfer_or_spend',
  });
  await afterPosted(
    ctx,
    snapshots.map((t) => t.id),
  );
  return { ruleId, revertedTransactionIds: snapshots.map((t) => t.id) };
}
