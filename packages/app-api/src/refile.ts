/**
 * Change category that teaches nett (owner, 4 Dec: "Transaction detail, Change category … saves a
 * rule"). `refile` files one payment under a category and saves the rule an answer would save for
 * it (core `ruleFromAnswer`, what `editTransaction` runs with `saveAsRule`), but it returns the
 * rule, so the app can offer Undo. When a more specific rule would still beat that rule, the rule
 * saved takes that rule's match instead, so it files the next payment like this one under the new
 * category (refile-rule.ts, review-21). `previewRefile` says beforehand which rule and what it
 * would file, with the same choice and matching, writing nothing.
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
import { actionFits, ruleMatches, ruleSummary } from '@nett/core/rules/index.ts';
import type { Rule, SystemRole } from '@nett/core/types.ts';
import { NettError, entries, transactions } from '@nett/server';
import type { Ctx, TransactionDetail } from '@nett/server';
import { afterPosted } from '@nett/server/engine/hooks.ts';
import { actionFromLines } from '@nett/server/engine/lines.ts';
import { loadPlaces, placeCurrencies } from '@nett/server/engine/places.ts';
import type { Places } from '@nett/server/engine/places.ts';
import { loadSnapshot, loadSnapshots, subjectOf } from '@nett/server/engine/reclassify.ts';
import type { TxnSnapshot } from '@nett/server/engine/reclassify.ts';
import { CLASSIFY_KINDS, applyRuleToWaiting, insertRule, nameMap } from '@nett/server/engine/rules.ts';
import { lockRefileRule, refileRuleChoice, ruleBasis } from './refile-rule.ts';
import type { RefileRuleChoice } from './refile-rule.ts';

export interface RefileInput {
  transactionId: string;
  categoryId: string;
}

/** GET /v1/transactions/:id/refile-preview: what POST …/refile would do. Nothing is written. */
export interface RefilePreview {
  /** The rule it would file by, saved or reused ("Merchant is "SAMPLE CAFE" -> Groceries"); null when the payment has nothing safe to match on: only it is filed. */
  rule: { summary: string } | null;
  /** Other payments waiting in Questions that the rule would file at once. */
  alsoFiledTransactionIds: string[];
}

/** POST /v1/transactions/:id/refile. */
export interface RefileResult {
  /** The payment, filed under the category. */
  transaction: TransactionDetail;
  /**
   * The rule this refile files by; null when none could be derived (as in the preview).
   * `created`: true when this refile saved it, false when the owner's active rule that already
   * files payments like this one under the category was reused. Undo never reverses more than the
   * action did, so the app's Undo removes the rule (POST /v1/rules/:id/undo) only when `created`
   * is true; otherwise it only files the payment back and the rule stays.
   */
  rule: { id: string; summary: string; created: boolean } | null;
  /** Other waiting payments the rule filed (their questions auto-resolved). */
  alsoFiledTransactionIds: string[];
}

/** Places a picker never offers (apps/web/src/lib/data/picker.ts): filing under them answers nothing. */
const NOT_AN_ANSWER: ReadonlySet<SystemRole> = new Set(['uncategorised', 'unidentified', 'cash_untracked']);

export const REFILE_MESSAGES = {
  notOneCategory:
    'Change category works only for a payment filed under one category. A split bill, money for a person, a transfer or income keeps its shares: change it in Questions or on the web.',
  cashGap:
    'This is the gap a cash count found, not a payment to a category: Change category does not apply to it.',
} as const;

/**
 * The payment can be re-filed from its detail: it is the user's and not void, it has no open
 * question (answering that files it and can teach a rule, in Questions), it is filed under exactly
 * one plain category, and the target is a category that answers something. Both routes check
 * this first, so the preview refuses exactly what the write refuses (review-19).
 *
 * One plain category only: the core edit replaces the whole classification side, so re-filing a
 * split bill would drop the people's shares, and a payment for a person would stop being owed;
 * a transfer or a payment in two currencies cannot take a category at all. Whether a split
 * should keep its shares and swap only its category is an owner question, not built.
 */
async function checkRefile(ctx: Ctx, places: Places, input: RefileInput): Promise<TxnSnapshot> {
  const detail = await transactions.getTransaction(ctx, input.transactionId);
  if (detail.state === 'void') throw new NettError('conflict', 'This payment is void.');
  if (detail.questionId !== null) {
    throw new NettError('conflict', 'This payment has an open question: answer it in Questions.');
  }
  const txn = await loadSnapshot(ctx, places, input.transactionId);
  if (actionFromLines(txn.lines)?.type !== 'categorize') {
    throw new NettError('conflict', REFILE_MESSAGES.notOneCategory);
  }
  // A cash count's gap sits under Cash, untracked: a plain line, but no category the owner chose.
  // Interim until the owner decides (refile it without a rule, or refuse): refused (review-20).
  const filedUnder = txn.lines.find((l) => l.kind === 'expense')?.systemRole ?? null;
  if (txn.kind === 'cash_gap' || (filedUnder !== null && NOT_AN_ANSWER.has(filedUnder))) {
    throw new NettError('conflict', REFILE_MESSAGES.cashGap);
  }
  const category = places.get(input.categoryId);
  if (category.kind !== 'expense' || category.archived) {
    throw new NettError('invalid_input', `${category.name} is not a category.`);
  }
  if (category.systemRole !== null && NOT_AN_ANSWER.has(category.systemRole)) {
    throw new NettError('invalid_input', `${category.name} files nothing: pick a category.`);
  }
  return txn;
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

/** The choice as a rule to summarise and match: the reused one, or the new one as it would be saved now. */
function asRule(ctx: Ctx, choice: RefileRuleChoice): Rule {
  if (choice.kind === 'reuse') return choice.rule;
  return { ...choice.rule, id: '', active: true, createdAt: ctx.now.toISOString() }; // not saved: only matched
}

/** Who saved a rule outside an answer, as ruleFromAnswer records it: the user's agent or the user. */
function createdVia(ctx: Ctx): 'agent' | 'manual' {
  return ctx.actor.type === 'agent_token' || ctx.actor.type === 'oauth' ? 'agent' : 'manual';
}

export async function previewRefile(ctx: Ctx, input: RefileInput): Promise<RefilePreview> {
  const places = await loadPlaces(ctx);
  const txn = await checkRefile(ctx, places, input);
  const basis = await ruleBasis(ctx, txn, input.categoryId);
  if (basis === null) return { rule: null, alsoFiledTransactionIds: [] };
  const rule = asRule(ctx, await refileRuleChoice(ctx, places, basis));
  return {
    rule: { summary: ruleSummary(rule, await nameMap(ctx, places)) },
    alsoFiledTransactionIds: await waitingMatches(ctx, places, rule, input.transactionId),
  };
}

export async function refile(ctx: Ctx, input: RefileInput): Promise<RefileResult> {
  // The payment's row first: an edit elsewhere (a split made on the web) cannot slip in between
  // the plain-category check and the edit (review-20). RLS keeps the lock to the owner's rows.
  await ctx.tx`select 1 from nett.transactions where id = ${input.transactionId} for update`;
  const places = await loadPlaces(ctx);
  const txn = await checkRefile(ctx, places, input);
  // The subject (merchant, description, direction) does not change with the category, so the rule
  // is chosen before the edit, under the advisory lock on the rule it files by (refile-rule.ts).
  const basis = await ruleBasis(ctx, txn, input.categoryId);
  const choice = basis === null ? null : await lockRefileRule(ctx, places, basis);
  // The core edit files it (and runs the post-posting hooks for it) ...
  const transaction = await entries.editTransaction(ctx, {
    transactionId: input.transactionId,
    classify: { type: 'categorize', categoryId: input.categoryId },
  });
  if (choice === null) return { transaction, rule: null, alsoFiledTransactionIds: [] };
  // ... then the rule: reused, or saved as ruleFromAnswer saves one without a question (the payment
  // stays unlinked), and it files the waiting payments it matches.
  const rule =
    choice.kind === 'reuse'
      ? choice.rule
      : await insertRule(ctx, {
          ...choice.rule,
          createdVia: createdVia(ctx),
          sourceQuestionId: null,
          sourceGroupKey: null,
        });
  await ctx.tx`update nett.rules set hit_count = hit_count + 1, last_hit_at = ${ctx.now} where id = ${rule.id}`;
  const applied = await applyRuleToWaiting(ctx, places, rule, {
    excludeTransactionIds: [input.transactionId],
    includeUnclassified: false,
  });
  await afterPosted(ctx, applied.transactionIds);
  return {
    transaction,
    rule: {
      id: rule.id,
      summary: ruleSummary(rule, await nameMap(ctx, places)),
      created: choice.kind === 'save',
    },
    alsoFiledTransactionIds: applied.transactionIds,
  };
}
