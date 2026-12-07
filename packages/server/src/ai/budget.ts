import type { Ctx } from '../db.ts';
import { one } from '../db.ts';

// Upper bound using the published long-context cache-write and output prices. A live request
// cannot exceed the configured context and output limits. The provider is off unless approved.
const MAX_COST_MICRO_USD = 265_000;

export async function reserveLiveBudget(ctx: Ctx, callId: string): Promise<'off' | 'cap' | null> {
  const row = one(
    await ctx.tx<{ reason: 'off' | 'cap' | null }[]>`
    select nett.ai_reserve_budget(${callId}, ${MAX_COST_MICRO_USD}) as reason`,
    'AI spend reservation',
  );
  return row.reason;
}
