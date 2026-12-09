/**
 * The planning modules' only door to other builders' use-cases (questions, notifications,
 * shared-bill templates). Errors propagate: a failing hook rolls back the caller's transaction.
 * Tests swap in a recorder with setPlanningHooks and restore the previous hooks afterwards.
 *
 * The defaults are leaf modules (questions-store, notify, engine/templates), never review.ts or
 * entries.ts: those import the engine, whose posting hook imports planning.
 */
import type { QuestionDraft } from '@nett/core/types.ts';
import type { SharedBillTemplateInput } from '../contracts.ts';
import type { Ctx } from '../db.ts';
import { upsertTemplate } from '../engine/templates.ts';
import { enqueueNotification } from '../notify.ts';
import type { NotificationInput } from '../notify.ts';
import { raiseQuestion } from '../questions-store.ts';

export interface PlanningHooks {
  /** review.raiseQuestion: the question id (an open duplicate's id on dedupe). */
  raiseQuestion: (
    ctx: Ctx,
    draft: QuestionDraft,
    opts?: { transactionId?: string | null; push?: boolean },
  ) => Promise<string | null>;
  enqueueNotification: (ctx: Ctx, n: NotificationInput) => Promise<void>;
  /** entries.upsertSharedBillTemplate: the template id. */
  upsertSharedBillTemplate: (ctx: Ctx, input: SharedBillTemplateInput) => Promise<{ id: string }>;
}

export const DEFAULT_PLANNING_HOOKS: PlanningHooks = Object.freeze({
  raiseQuestion,
  enqueueNotification,
  upsertSharedBillTemplate: upsertTemplate,
});

let active: PlanningHooks = DEFAULT_PLANNING_HOOKS;

export function planningHooks(): PlanningHooks {
  return active;
}

/** Replaces the hooks (tests). Returns the previous hooks so the caller can restore them. */
export function setPlanningHooks(hooks: PlanningHooks): PlanningHooks {
  const previous = active;
  active = hooks;
  return previous;
}
