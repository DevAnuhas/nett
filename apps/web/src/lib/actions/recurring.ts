'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { recurring } from '@nett/server';
import { mutate } from '@/lib/data/mutate';
import { uiError } from '@/lib/ui-error';
import type { ActionResult } from '@/lib/data/result';

const KEY = z.string().regex(/^[0-9a-f]{64}$/u);
const INPUT = z.object({ seriesId: KEY, evidenceVersion: KEY, decision: z.enum(['confirmed', 'dismissed']) });

export async function recurringDecisionAction(input: unknown): Promise<ActionResult<null>> {
  const parsed = INPUT.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const result = await mutate({
    action: 'recurring_decision',
    real: async (ctx) => {
      await recurring.decideRecurringCharge(ctx, parsed.data);
      return null;
    },
    fixture: () => null,
  });
  if (result.ok) {
    revalidatePath('/questions');
    revalidatePath('/plan');
  }
  return result;
}
