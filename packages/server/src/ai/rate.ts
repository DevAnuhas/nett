/**
 * The rate of Explain and Answer (docs/ai.md §10.4, proposed for the owner): at most
 * AI_POLICY.explainsPerHour model calls in any hour per person, so one person cannot spend the day's
 * cap. Counted from the person's `ai_calls`, calls still in flight included: each call reserves its
 * row before the model is called, under a per-owner lock, so calls made at the same moment queue
 * there and see each other (D-122). A failure counts too: each could cost. Learning a format is
 * rated the same way over a day (formats/rate.ts, D-131).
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
  if (minutes <= 1) return 'a minute';
  return minutes < 120 ? `${minutes} minutes` : `${Math.ceil(minutes / 60)} hours`;
}

/** How a kind of call is rated: its log kind, window, limit, anchor query and refusal words. */
export interface CallRate {
  kind: 'explanation' | 'statement_format' | 'sms_format';
  windowMs: number;
  limit: number;
  /** The limit-th newest call in the window (nett.ai_*_rate_anchor), or null when there is room. */
  anchor: (ctx: Ctx, since: Date, offset: number) => Promise<Date | null>;
  refusal: (limit: number, retryIn: string) => string;
}

const EXPLAIN_RATE: CallRate = {
  kind: 'explanation',
  windowMs: HOUR_MS,
  limit: AI_POLICY.explainsPerHour,
  anchor: async (ctx, since, offset) =>
    one(
      await ctx.tx<{ started_at: Date | null }[]>`
      select nett.ai_explain_rate_anchor(${since}, ${offset}) as started_at`,
    ).started_at,
  refusal: (limit, retryIn) =>
    `Nett worked out ${limit} payments from your words in the last hour. Try again in ${retryIn}, or choose an answer.`,
};

/** `rate_limited` with `detail.retryAfter` (whole seconds until a call leaves the window), or nothing. */
async function checkRate(ctx: Ctx, rate: CallRate): Promise<void> {
  const since = new Date(ctx.now.getTime() - rate.windowMs);
  // The limit-th newest call in the window: once it leaves the window, there is room again.
  const blocking = await rate.anchor(ctx, since, Math.max(0, rate.limit - 1));
  if (blocking === null) return;
  const retryAfter = Math.max(1, Math.ceil((blocking.getTime() + rate.windowMs - ctx.now.getTime()) / 1000));
  throw new NettError('rate_limited', rate.refusal(rate.limit, tryAgainIn(retryAfter)), { retryAfter });
}

/**
 * Reserves the call's `ai_calls` row, in flight, or refuses `rate_limited`. Takes the owner's rate
 * lock first (a transaction-scoped advisory lock, held to the end of this short transaction), so
 * concurrent calls count each other's reservations. The row is settled after the call
 * (explain-calls.ts settleCall); one never settled (the process died) stays an outage that cost
 * nothing and still counts toward the window.
 */
export async function reserveRatedCall(
  ctx: Ctx,
  rate: CallRate,
  settings: { model: string; promptVersion: string; priceVersion: string },
  callId: string = crypto.randomUUID(),
): Promise<string> {
  await ctx.tx`select pg_advisory_xact_lock(hashtextextended(${`nett.ai_rate:${ctx.userId}`}, 0))`;
  await checkRate(ctx, rate);
  const row = one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.ai_calls (id, kind, model, prompt_version, price_version, started_at, latency_ms,
                                 outcome, error_code)
      values (${callId}, ${rate.kind}, ${settings.model}, ${settings.promptVersion}, ${settings.priceVersion},
              ${ctx.now}, 0, 'outage', ${IN_FLIGHT})
      returning id`,
    'call',
  );
  return row.id;
}

/** Explain and Answer's reservation: at most `limit` calls in any hour (D-122). */
export async function reserveCall(
  ctx: Ctx,
  settings: Pick<ExplainSettings, 'model' | 'promptVersion'>,
  limit: number = AI_POLICY.explainsPerHour,
  callId = crypto.randomUUID(),
): Promise<string> {
  return reserveRatedCall(
    ctx,
    { ...EXPLAIN_RATE, limit },
    { ...settings, priceVersion: MODEL_PRICES.version },
    callId,
  );
}
