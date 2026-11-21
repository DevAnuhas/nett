import { describe, expect, it } from 'vitest';
import type { QuestionDraft } from '@nett/core/types.ts';
import type { Ctx } from '../../../src/db.ts';
import { NettError } from '../../../src/errors.ts';
import { createPlanningHooks, planningHooks, setPlanningHooks } from '../../../src/planning/hooks.ts';
import type { HookTargets } from '../../../src/planning/hooks.ts';

// The hooks only pass ctx through to their targets; a real Ctx needs a live transaction.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- stand-in ctx that is never dereferenced
const ctx = {} as Ctx;
const draft: QuestionDraft = {
  kind: 'savings_transfer',
  prompt: 'Payday: Rs 1.00 on 1 Dec. Move Rs 1.00 to savings first?',
  options: [
    { id: 'a', label: 'Move Rs 1.00', action: { type: 'confirm_savings', amountMinor: 100 }, rulable: false },
    { id: 'other', label: 'Something else', action: { type: 'something_else' }, rulable: false },
  ],
  bestOptionId: 'a',
  urgent: false,
  dedupeKey: 'cycle:test:savings_transfer',
};
const template = { name: 'Phone', matchPattern: 'TELCO', myCategoryId: 'c', myWeight: 1, shares: [] };
const notification = { kind: 'payday', title: 't', body: 'b', url: '/' } as const;

function failingWith(failure: Error): HookTargets {
  const fail = async (): Promise<never> => {
    throw failure;
  };
  return { raiseQuestion: fail, enqueueNotification: fail, upsertSharedBillTemplate: fail };
}

async function nothing(): Promise<void> {
  // A notification outbox that accepts everything.
}

describe('createPlanningHooks', () => {
  it('passes results through', async () => {
    const hooks = createPlanningHooks({
      raiseQuestion: async () => 'q-1',
      enqueueNotification: nothing,
      upsertSharedBillTemplate: async () => ({ id: 't-1' }),
    });
    await expect(hooks.raiseQuestion(ctx, draft)).resolves.toBe('q-1');
    await expect(hooks.enqueueNotification(ctx, notification)).resolves.toBeUndefined();
    await expect(hooks.upsertSharedBillTemplate(ctx, template)).resolves.toStrictEqual({ id: 't-1' });
  });

  it('swallows not_implemented (stubs of modules other builders own)', async () => {
    const hooks = createPlanningHooks(failingWith(new NettError('not_implemented', 'stub')));
    await expect(hooks.raiseQuestion(ctx, draft)).resolves.toBeNull();
    await expect(hooks.enqueueNotification(ctx, notification)).resolves.toBeUndefined();
    await expect(hooks.upsertSharedBillTemplate(ctx, template)).resolves.toBeNull();
  });

  it.each([new NettError('invalid_input', 'bad'), new NettError('conflict', 'taken'), new Error('boom')])(
    'propagates every other error (%s)',
    async (failure) => {
      const hooks = createPlanningHooks(failingWith(failure));
      await expect(hooks.raiseQuestion(ctx, draft)).rejects.toBe(failure);
      await expect(hooks.enqueueNotification(ctx, notification)).rejects.toBe(failure);
      await expect(hooks.upsertSharedBillTemplate(ctx, template)).rejects.toBe(failure);
    },
  );
});

describe('setPlanningHooks', () => {
  it('swaps the active hooks and hands back the previous ones', () => {
    const replacement = createPlanningHooks(failingWith(new Error('x')));
    const previous = setPlanningHooks(replacement);
    try {
      expect(planningHooks()).toBe(replacement);
    } finally {
      setPlanningHooks(previous);
    }
    expect(planningHooks()).toBe(previous);
  });
});
