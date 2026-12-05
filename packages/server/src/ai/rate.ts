/**
 * The rate of Explain and Answer (docs/ai.md §10.4, proposed for the owner): at most
 * AI_POLICY.explainsPerHour model calls in any hour per person, so one person cannot spend the day's
 * cap. Counted from the person's `ai_calls` (every explanation call, failures included: each could
 * cost). Checked before the call in the read transaction; like the cap, calls already in flight can
 * pass it together, so it can be exceeded by at most those.
 */
import type { Ctx } from '../db.ts';
import { NettError } from '../errors.ts';
import { AI_POLICY } from './config.ts';

const HOUR_MS = 3_600_000;

/** `rate_limited` with `detail.retryAfter` (whole seconds until a call leaves the hour), or nothing. */
export async function checkExplainRate(ctx: Ctx, limit: number = AI_POLICY.explainsPerHour): Promise<void> {
  const since = new Date(ctx.now.getTime() - HOUR_MS);
  // The limit-th newest call in the hour: once it is an hour old, there is room again.
  const rows = await ctx.tx<{ started_at: Date }[]>`
    select started_at from nett.ai_calls
    where kind = 'explanation' and started_at > ${since}
    order by started_at desc
    offset ${Math.max(0, limit - 1)} limit 1`;
  const [blocking] = rows;
  if (blocking === undefined) return;
  const retryAfter = Math.max(
    1,
    Math.ceil((blocking.started_at.getTime() + HOUR_MS - ctx.now.getTime()) / 1000),
  );
  throw new NettError(
    'rate_limited',
    `Nett worked out ${limit} payments from your words in the last hour. Try again in ${Math.ceil(retryAfter / 60)} minutes, or choose an answer.`,
    { retryAfter },
  );
}
