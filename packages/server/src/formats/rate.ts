/**
 * The rate of format learning (docs/learned-formats.md §6, proposed for the owner): at most
 * FORMAT_LEARNING.learnsPerDay learning calls in any 24 hours per person, statements and SMS
 * together, counted like Explain's (ai/rate.ts): the person's log and the project-wide reservations,
 * calls in flight included. Each call is logged under its own kind, so their spend stays apart.
 */
import { reserveRatedCall } from '../ai/rate.ts';
import type { CallRate } from '../ai/rate.ts';
import { MODEL_PRICES } from '../ai/config.ts';
import type { Ctx } from '../db.ts';
import { one } from '../db.ts';
import { FORMAT_LEARNING, FORMAT_SETTINGS } from './config.ts';

const DAY_MS = 86_400_000;

/** What was learned: a statement layout or an SMS wording. */
export type FormatKind = 'statement_format' | 'sms_format';

export const FORMAT_RATE: CallRate = {
  kind: 'statement_format',
  windowMs: DAY_MS,
  limit: FORMAT_LEARNING.learnsPerDay,
  anchor: async (ctx, since, offset) =>
    one(
      await ctx.tx<{ started_at: Date | null }[]>`
      select nett.ai_format_rate_anchor(${since}, ${offset}) as started_at`,
    ).started_at,
  refusal: (limit, retryIn) =>
    `Nett learned ${limit} new layouts and wordings for you in the last day. Try again in ${retryIn}, or add the payments by hand.`,
};

/** Reserves a learning call's `ai_calls` row of its kind, in flight, or refuses `rate_limited`. */
export async function reserveFormatCall(
  ctx: Ctx,
  kind: FormatKind,
  limit: number = FORMAT_LEARNING.learnsPerDay,
): Promise<string> {
  return reserveRatedCall(
    ctx,
    { ...FORMAT_RATE, kind, limit },
    {
      model: FORMAT_SETTINGS.model,
      promptVersion: kind === 'sms_format' ? FORMAT_SETTINGS.smsPromptVersion : FORMAT_SETTINGS.promptVersion,
      priceVersion: MODEL_PRICES.version,
    },
  );
}
