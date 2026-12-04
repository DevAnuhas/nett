/**
 * Change category that teaches nett (owner, 4 Dec: "Transaction detail, Change category … saves a
 * rule"). `refile` files one payment under a category and saves the rule an answer would save for
 * it, exactly what `editTransaction` does with `saveAsRule` (core `ruleFromAnswer`), but it returns
 * the rule, so the app can offer Undo. `previewRefile` says beforehand what that rule would file,
 * with the same matching and writing nothing.
 *
 * Built only on @nett/server and @nett/core (no app-api imports), so the web can share it once it
 * moves into `entries` (until then the engine modules below are imported directly).
 *
 * What the rule files: the core's choice for a rule from an answer. Other payments still waiting
 * for an answer (an open categorize / transfer_or_spend question) that it matches are filed at once
 * and their questions auto-resolve; payments already filed stay as they are; future ones are filed
 * as they arrive. The re-filed payment itself is not linked to the rule (an edit without a question
 * never is), so undoing the rule leaves it where the owner put it.
 */
import { actionFits, deriveRule, ruleMatches, ruleSummary } from '@nett/core/rules/index.ts';
import type { RuleDraft } from '@nett/core/rules/index.ts';
import type { Rule, SystemRole } from '@nett/core/types.ts';
import { NettError, entries, transactions } from '@nett/server';
import type { Ctx, TransactionDetail } from '@nett/server';
import { afterPosted } from '@nett/server/engine/hooks.ts';
import { loadPlaces, placeCurrencies } from '@nett/server/engine/places.ts';
import type { Places } from '@nett/server/engine/places.ts';
import { loadSnapshot, loadSnapshots, subjectOf } from '@nett/server/engine/reclassify.ts';
import { ruleFromAnswer } from '@nett/server/engine/rule-from-answer.ts';
import { ruleSubjects } from '@nett/server/engine/rule-subjects.ts';
import { CLASSIFY_KINDS, nameMap } from '@nett/server/engine/rules.ts';

export interface RefileInput {
  transactionId: string;
  categoryId: string;
}

/** GET /v1/transactions/:id/refile-preview: what POST …/refile would do. Nothing is written. */
export interface RefilePreview {
  /** The rule it would save ("Merchant is "SAMPLE CAFE" -> Groceries"); null when the payment has nothing safe to match on: only it is filed. */
  rule: { summary: string } | null;
  /** Other payments waiting in Questions that the rule would file at once. */
  alsoFiledTransactionIds: string[];
}

/** POST /v1/transactions/:id/refile. */
export interface RefileResult {
  /** The payment, filed under the category. */
  transaction: TransactionDetail;
  /** The rule saved (Undo: POST /v1/rules/:id/undo); null when none could be (as in the preview). */
  rule: { id: string; summary: string } | null;
  /** Other waiting payments the rule filed (their questions auto-resolved). */
  alsoFiledTransactionIds: string[];
}

/** Places a picker never offers (apps/web/src/lib/data/picker.ts): filing under them answers nothing. */
const NOT_AN_ANSWER: ReadonlySet<SystemRole> = new Set(['uncategorised', 'unidentified', 'cash_untracked']);

/**
 * The payment can be re-filed from its detail: it is the user's and not void, it has no open
 * question (answering that files it and can teach a rule, in Questions), and the target is a
 * category that answers something.
 */
async function checkRefile(ctx: Ctx, places: Places, input: RefileInput): Promise<void> {
  const detail = await transactions.getTransaction(ctx, input.transactionId);
  if (detail.state === 'void') throw new NettError('conflict', 'This payment is void.');
  if (detail.questionId !== null) {
    throw new NettError('conflict', 'This payment has an open question: answer it in Questions.');
  }
  const category = places.get(input.categoryId);
  if (category.kind !== 'expense' || category.archived) {
    throw new NettError('invalid_input', `${category.name} is not a category.`);
  }
  if (category.systemRole !== null && NOT_AN_ANSWER.has(category.systemRole)) {
    throw new NettError('invalid_input', `${category.name} files nothing: pick a category.`);
  }
}

/** The rule `ruleFromAnswer` would derive for this payment and action (same subject, same draft). */
async function draftFor(ctx: Ctx, places: Places, input: RefileInput): Promise<RuleDraft | null> {
  const txn = await loadSnapshot(ctx, places, input.transactionId);
  const subjects = await ruleSubjects(ctx, [txn]);
  const subject = subjects.get(txn.id) ?? null;
  return subject === null ? null : deriveRule(subject, { type: 'categorize', categoryId: input.categoryId });
}

/**
 * The payments `applyRuleToWaiting(…, { excludeTransactionIds: [source], includeUnclassified:
 * false })` would file with this rule: not void, an open classify question, matched by the rule
 * and the action fits. Kept in step with the core by a DB test that compares it with the write.
 */
async function waitingMatches(ctx: Ctx, places: Places, rule: Rule, sourceId: string): Promise<string[]> {
  const candidates = await ctx.tx<{ id: string }[]>`
    select distinct t.id from nett.transactions t
    where t.state <> 'void' and t.id <> ${sourceId}
      and exists (select 1 from nett.questions q where q.transaction_id = t.id and q.status = 'open'
                    and q.kind = any(${[...CLASSIFY_KINDS]}::text[]))`;
  const snapshots = await loadSnapshots(
    ctx,
    places,
    candidates.map((c) => c.id),
  );
  const currencies = placeCurrencies(places);
  return [...snapshots.values()]
    .filter((t) => {
      const subject = subjectOf(t);
      return ruleMatches(rule, subject) && actionFits(rule.action, subject, currencies);
    })
    .map((t) => t.id);
}

export async function previewRefile(ctx: Ctx, input: RefileInput): Promise<RefilePreview> {
  const places = await loadPlaces(ctx);
  await checkRefile(ctx, places, input);
  const draft = await draftFor(ctx, places, input);
  if (draft === null) return { rule: null, alsoFiledTransactionIds: [] };
  const rule: Rule = {
    ...draft,
    id: '', // not saved: only matched

    amountMinMinor: null,
    amountMaxMinor: null,
    active: true,
    createdAt: ctx.now.toISOString(),
  };
  return {
    rule: { summary: ruleSummary(rule, await nameMap(ctx, places)) },
    alsoFiledTransactionIds: await waitingMatches(ctx, places, rule, input.transactionId),
  };
}

export async function refile(ctx: Ctx, input: RefileInput): Promise<RefileResult> {
  const places = await loadPlaces(ctx);
  await checkRefile(ctx, places, input);
  const action = { type: 'categorize', categoryId: input.categoryId } as const;
  // The core edit files it (and runs the post-posting hooks for it) ...
  const transaction = await entries.editTransaction(ctx, {
    transactionId: input.transactionId,
    classify: action,
  });
  // ... then the rule, as editTransaction's saveAsRule saves it (no question: the payment stays unlinked).
  const made = await ruleFromAnswer(ctx, places, {
    questionId: null,
    transactionId: input.transactionId,
    action,
  });
  if (made === null) return { transaction, rule: null, alsoFiledTransactionIds: [] };
  await afterPosted(ctx, made.filed);
  return {
    transaction,
    rule: { id: made.rule.id, summary: made.summary },
    alsoFiledTransactionIds: made.filed,
  };
}
