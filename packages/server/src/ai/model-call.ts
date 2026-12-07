/**
 * How one model call went, for the AI log (`ai_calls`, docs/ai.md §13.3) and the spend cap: the
 * outcome, a short error code, the usage when the model answered, and the cost from the versioned
 * prices (config.ts MODEL_PRICES). Never content.
 *
 * The port (contracts-ai-model.ts AiModelPort) rejects with `ai_unavailable` (`timeout` or
 * `outage`), so the person hears only the reason. A failure from the OpenAI adapter is a
 * ModelCallError: the same `ai_unavailable` error, raised through `aiUnavailable`, which also says
 * for the log whether the output was malformed and what the call used. Any other rejection (a
 * double's, or a bug) is logged as an outage with no usage.
 */
import type { ModelUsage } from '../contracts-ai-model.ts';
import { aiUnavailable, aiUnavailableReason, NettError } from '../errors.ts';
import type { AiUnavailableReason } from '../errors.ts';
import { MODEL_PRICES } from './config.ts';
import type { ModelPrices } from './config.ts';

export type ModelCallOutcome = 'ok' | 'timeout' | 'outage' | 'invalid_output';

/** What the adapter knows about a failed call. */
export interface ModelFailure {
  outcome: Exclude<ModelCallOutcome, 'ok'>;
  /** A short machine code ('http_503', 'network', 'refusal', 'output_keys'): never content. */
  errorCode: string;
  /** What the call used when the model answered (malformed output still costs). */
  usage: ModelUsage | null;
}

function reasonFor(outcome: ModelFailure['outcome']): AiUnavailableReason {
  return outcome === 'timeout' ? 'timeout' : 'outage';
}

/** `ai_unavailable` with the failure kept for the log. Its message and detail are aiUnavailable's. */
export class ModelCallError extends NettError {
  readonly failure: ModelFailure;
  constructor(failure: ModelFailure) {
    const base = aiUnavailable(reasonFor(failure.outcome));
    super(base.code, base.message, base.detail);
    this.name = 'ModelCallError';
    this.failure = failure;
  }
}

/** The failure a port's rejection stands for, and the error the person hears. */
export function failureOf(error: unknown): { failure: ModelFailure; error: NettError } {
  if (error instanceof ModelCallError) return { failure: error.failure, error };
  const reason = aiUnavailableReason(error);
  if (reason === 'timeout') {
    return {
      failure: { outcome: 'timeout', errorCode: 'timeout', usage: null },
      error: aiUnavailable(reason),
    };
  }
  return {
    failure: { outcome: 'outage', errorCode: reason === null ? 'port_error' : 'outage', usage: null },
    error: aiUnavailable('outage'),
  };
}

/** Whole micro-USD for `tokens` at `perMillion`, rounded up: spend is never under-counted. */
function microUsd(tokens: number, perMillion: number): bigint {
  const product = BigInt(tokens) * BigInt(perMillion);
  return (product + 999_999n) / 1_000_000n;
}

/**
 * What a call cost in micro-USD at the configured prices. A model with no price costs nothing and
 * is logged as such; the price table must name every model the adapter calls (a unit test holds it).
 */
export function callCost(usage: ModelUsage | null, prices: ModelPrices = MODEL_PRICES): number {
  if (usage === null) return 0;
  const price = prices.perMillion[usage.model];
  if (price === undefined) return 0;
  const long = usage.inputTokens > 272_000;
  const inputFactor = long ? 2 : 1;
  const outputRate = long ? (price.output * 3) / 2 : price.output;
  // Without a complete cache breakdown, count every input token at the highest applicable rate.
  const cache = usage.cache ?? { readTokens: 0, writtenTokens: usage.inputTokens };
  const regularTokens = usage.inputTokens - cache.readTokens - cache.writtenTokens;
  const total =
    microUsd(regularTokens, price.input * inputFactor) +
    microUsd(cache.readTokens, price.cachedInput * inputFactor) +
    microUsd(cache.writtenTokens, price.cacheWrite * inputFactor) +
    microUsd(usage.outputTokens, outputRate);
  const cost = Number(total);
  if (!Number.isSafeInteger(cost)) throw new RangeError('a model call cost more than a safe integer');
  return cost;
}
