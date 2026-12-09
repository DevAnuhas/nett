'use server';
/** Every Plan section goes through planning.setPlan (the use-case validates in depth). */
import { refresh } from 'next/cache';
import { inputSchemas } from '@nett/mcp/schemas.ts';
import { planning } from '@nett/server';
import type { PlanView, SetPlanInput } from '@nett/server/contracts.ts';
import { mutate } from '@/lib/data/mutate';
import type { ActionResult } from '@/lib/data/result';
import { explainRefusal, uiError } from '@/lib/ui-error';

export async function setPlanAction(input: SetPlanInput): Promise<ActionResult<PlanView>> {
  if (!inputSchemas.set_plan.safeParse(input).success) return { ok: false, error: uiError('invalid_input') };
  const result = await mutate({
    action: 'set_plan',
    real: async (ctx) => planning.setPlan(ctx, input),
    fixture: async () => {
      const f = await import('@/dev/fixtures');
      return f.plan;
    },
    detail: { section: input.section },
    // A savings decision the bank feed may already have moved.
    explain: explainRefusal('bank_feed_duplicate', 'Not moved'),
  });
  if (result.ok) refresh();
  return result;
}
