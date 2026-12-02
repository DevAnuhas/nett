/**
 * The planning modules' only door to other builders' use-cases (questions, notifications,
 * shared-bill templates). Tests swap in a recorder with setPlanningHooks and restore the previous
 * hooks afterwards.
 *
 * TODO(orchestrator): remove the not_implemented swallowing once engine/platform land. Until then
 * review.raiseQuestion, notify.enqueueNotification and entries.upsertSharedBillTemplate are stubs
 * that reject with NettError('not_implemented'); planning keeps working without them (the rows it
 * owns, e.g. pay_cycles, are still written). Any other error propagates.
 */
import type { QuestionDraft } from '@nett/core/types.ts';
import type { SharedBillTemplateInput } from '../contracts.ts';
import type { Ctx } from '../db.ts';
import { upsertSharedBillTemplate } from '../entries.ts';
import { NettError } from '../errors.ts';
import { enqueueNotification } from '../notify.ts';
import type { NotificationInput } from '../notify.ts';
import { raiseQuestion } from '../review.ts';

export interface PlanningHooks {
  /** Question id, or null when questions are not available yet. */
  raiseQuestion: (
    ctx: Ctx,
    draft: QuestionDraft,
    opts?: { transactionId?: string | null },
  ) => Promise<string | null>;
  enqueueNotification: (ctx: Ctx, n: NotificationInput) => Promise<void>;
  /** Template id, or null when templates are not available yet. */
  upsertSharedBillTemplate: (ctx: Ctx, input: SharedBillTemplateInput) => Promise<{ id: string } | null>;
}

export interface HookTargets {
  raiseQuestion: (
    ctx: Ctx,
    draft: QuestionDraft,
    opts?: { transactionId?: string | null },
  ) => Promise<string>;
  enqueueNotification: (ctx: Ctx, n: NotificationInput) => Promise<void>;
  upsertSharedBillTemplate: (ctx: Ctx, input: SharedBillTemplateInput) => Promise<{ id: string }>;
}

export function isNotImplemented(error: unknown): boolean {
  return error instanceof NettError && error.code === 'not_implemented';
}

async function unlessNotImplemented<T>(call: () => Promise<T>): Promise<T | null> {
  try {
    return await call();
  } catch (error) {
    if (isNotImplemented(error)) return null;
    throw error;
  }
}

/** Wraps real use-cases so that only `not_implemented` is tolerated. */
export function createPlanningHooks(targets: HookTargets): PlanningHooks {
  return {
    raiseQuestion: async (ctx, draft, opts) =>
      unlessNotImplemented(async () => targets.raiseQuestion(ctx, draft, opts)),
    enqueueNotification: async (ctx, n) => {
      await unlessNotImplemented(async () => targets.enqueueNotification(ctx, n));
    },
    upsertSharedBillTemplate: async (ctx, input) =>
      unlessNotImplemented(async () => targets.upsertSharedBillTemplate(ctx, input)),
  };
}

/** Live bindings read at call time (not import time), so import cycles between use-case modules are harmless. */
const DEFAULT_HOOKS = createPlanningHooks({
  raiseQuestion: async (ctx, draft, opts) => raiseQuestion(ctx, draft, opts),
  enqueueNotification: async (ctx, n) => enqueueNotification(ctx, n),
  upsertSharedBillTemplate: async (ctx, input) => upsertSharedBillTemplate(ctx, input),
});

let active: PlanningHooks = DEFAULT_HOOKS;

export function planningHooks(): PlanningHooks {
  return active;
}

/** Replaces the hooks (tests). Returns the previous hooks so the caller can restore them. */
export function setPlanningHooks(hooks: PlanningHooks): PlanningHooks {
  const previous = active;
  active = hooks;
  return previous;
}
