import { describe, expect, it } from 'vitest';
import { upsertTemplate } from '../../../src/engine/templates.ts';
import { enqueueNotification } from '../../../src/notify.ts';
import { raiseQuestion } from '../../../src/questions-store.ts';
import { DEFAULT_PLANNING_HOOKS, planningHooks, setPlanningHooks } from '../../../src/planning/hooks.ts';
import type { PlanningHooks } from '../../../src/planning/hooks.ts';

async function fail(): Promise<never> {
  throw new Error('replacement hook');
}

function rejecting(): PlanningHooks {
  return { raiseQuestion: fail, enqueueNotification: fail, upsertSharedBillTemplate: fail };
}

describe('planning hooks', () => {
  it('default to the real use-cases with nothing in between (errors propagate untouched)', () => {
    expect(DEFAULT_PLANNING_HOOKS).toStrictEqual({
      raiseQuestion,
      enqueueNotification,
      upsertSharedBillTemplate: upsertTemplate,
    });
  });

  it('cannot be mutated in place (tests swap them with setPlanningHooks)', () => {
    expect(Object.isFrozen(DEFAULT_PLANNING_HOOKS)).toBe(true);
  });

  it('swaps the active hooks and hands back the previous ones', () => {
    const replacement = rejecting();
    const previous = setPlanningHooks(replacement);
    try {
      expect(planningHooks()).toBe(replacement);
    } finally {
      setPlanningHooks(previous);
    }
    expect(planningHooks()).toBe(previous);
  });
});
