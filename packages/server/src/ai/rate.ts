/**
 * The rate of Explain and Answer (docs/ai.md §10.4, proposed for the owner): at most
 * AI_POLICY.explainsPerHour model calls in any hour per person, so one person cannot spend the day's
 * cap. Counted from the person's `ai_calls`, calls still in flight included: each call reserves its
 * row before the model is called, under a per-owner lock, so calls made at the same moment queue
 * there and see each other (D-122). A failure counts too: each could cost.
 */
import type { Ctx } from '../db.ts';
import { one } from '../db.ts';
import { NettError } from '../errors.ts';
import { AI_POLICY, MODEL_PRICES } from './config.ts';
import type { ExplainSettings } from './config.ts';

const HOUR_MS = 3_600_000;

/** The error code of a reserved call that has not been settled yet (`nett.ai_settle_call`). */
export const IN_FLIGHT = 'in_flight';

function tryAgainIn(seconds: number): string {
  const minutes = Math.ceil(seconds / 60);
  return minutes <= 1 ? 'a minute' : `${minutes} minutes`;
}

/** `rate_limited` with `detail.retryAfter` (whole seconds until a call leaves the hour), or nothing. */
async function checkRate(ctx: Ctx, limit: number): Promise<void> {
  const since = new Date(ctx.now.getTime() - HOUR_MS);
  // The limit-th newest call in the hour: once it is an hour old, there is room again.
  const blocking = one(
    await ctx.tx<{ started_at: Date | null }[]>`
    select nett.ai_explain_rate_anchor(${since}, ${Math.max(0, limit - 1)}) as started_at`,
  );
  if (blocking.started_at === null) return;
  const retryAfter = Math.max(
    1,
    Math.ceil((blocking.started_at.getTime() + HOUR_MS - ctx.now.getTime()) / 1000),
  );
  throw new NettError(
    'rate_limited',
    `Nett worked out ${limit} payments from your words in the last hour. Try again in ${tryAgainIn(retryAfter)}, or choose an answer.`,
    { retryAfter },
  );
}

/**
 * Reserves the call's `ai_calls` row, in flight, or refuses `rate_limited`. Takes the owner's rate
 * lock first (a transaction-scoped advisory lock, held to the end of this short transaction), so
 * concurrent calls count each other's reservations. The row is settled after the call
 * (explain-calls.ts settleCall); one never settled (the process died) stays an outage that cost
 * nothing and still counts toward the hour.
 */
export async function reserveCall(
  ctx: Ctx,
  settings: Pick<ExplainSettings, 'model' | 'promptVersion'>,
  limit: number = AI_POLICY.explainsPerHour,
  callId = crypto.randomUUID(),
): Promise<string> {
  await ctx.tx`select pg_advisory_xact_lock(hashtextextended(${`nett.ai_rate:${ctx.userId}`}, 0))`;
  await checkRate(ctx, limit);
  const row = one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.ai_calls (id, kind, model, prompt_version, price_version, started_at, latency_ms,
                                 outcome, error_code)
      values (${callId}, 'explanation', ${settings.model}, ${settings.promptVersion}, ${MODEL_PRICES.version},
              ${ctx.now}, 0, 'outage', ${IN_FLIGHT})
      returning id`,
    'call',
  );
  return row.id;
}
