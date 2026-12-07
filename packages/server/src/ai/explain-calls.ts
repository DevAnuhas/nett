/**
 * The model call of Explain and Answer, and what it leaves behind (docs/ai.md §9, §13.3, §13.9):
 * the call itself under its timeout with no transaction open, its `ai_calls` row (every call,
 * failures included), and its spend. The gate and the spend are seams (`ExplainDeps`).
 */
import type { AiPorts, ExplanationOutput, ExplanationRequest, ModelAnswer } from '../contracts-ai-model.ts';
import type { Actor, Ctx, Sql } from '../db.ts';
import { one } from '../db.ts';
import type { NettError } from '../errors.ts';
import { reserveLiveBudget } from './budget.ts';
import { EXPLAIN_SETTINGS } from './config.ts';
import type { ExplainSettings, ModelPrices } from './config.ts';
import { requireAiGate } from './gate.ts';
import { callCost, failureOf } from './model-call.ts';
import type { ModelCallOutcome, ModelFailure } from './model-call.ts';

/** What Explain and Answer need from outside the use-case: real in production, doubles in tests. */
export interface ExplainDeps {
  /** The AI gate (ai/gate.ts requireAiGate): the ports to call, or `ai_unavailable`. */
  gate: (ctx: Ctx, ports: AiPorts | null) => Promise<AiPorts>;
  /** Optional admission seam. Live settlement records spend atomically. */
  reserveBudget?: typeof reserveLiveBudget;
  /** Observes the cost in tests. */
  recordSpend?: (sql: Sql, actor: Actor, costMicroUsd: number) => Promise<void>;
  settings: ExplainSettings;
  /** Milliseconds, for a call's latency. */
  clock: () => number;
}

export const EXPLAIN_DEPS: ExplainDeps = {
  gate: async (ctx, ports) => requireAiGate(ctx, ports),
  reserveBudget: reserveLiveBudget,
  settings: EXPLAIN_SETTINGS,
  clock: () => Date.now(),
};

export type CallResult<T = ExplanationOutput> =
  | { ok: true; answer: ModelAnswer<T>; startedAt: Date; latencyMs: number }
  | { ok: false; failure: ModelFailure; error: NettError; startedAt: Date; latencyMs: number };

/** The call, bounded by the model timeout. Never throws: a failure comes back as one. */
export async function callModel(
  ports: AiPorts,
  request: ExplanationRequest,
  ctx: { deps: ExplainDeps; startedAt: Date },
): Promise<CallResult> {
  const { deps, startedAt } = ctx;
  return callAi(async (signal) => ports.model.readExplanation(request, signal), {
    startedAt,
    timeoutMs: deps.settings.modelTimeoutMs,
    clock: deps.clock,
  });
}

export async function callAi<T>(
  run: (signal: AbortSignal) => Promise<ModelAnswer<T>>,
  { startedAt, timeoutMs, clock }: { startedAt: Date; timeoutMs: number; clock: () => number },
): Promise<CallResult<T>> {
  const started = clock();
  const latency = (): number => Math.max(0, Math.round(clock() - started));
  try {
    const answer = await run(AbortSignal.timeout(timeoutMs));
    return { ok: true, answer, startedAt, latencyMs: latency() };
  } catch (error) {
    const { failure, error: heard } = failureOf(error);
    return { ok: false, failure, error: heard, startedAt, latencyMs: latency() };
  }
}

/** What the call cost in micro-USD (nothing for a call that never answered). */
export function costOf(call: CallResult<unknown>, prices?: ModelPrices): number {
  return callCost(call.ok ? call.answer.usage : call.failure.usage, prices);
}

/**
 * Settles the call's reserved `ai_calls` row (rate.ts reserveCall): how it went and what it cost,
 * never content, through `nett.ai_settle_call`, which settles a row of the owner's once and only
 * while it is in flight (the table stays add-only for the owner's role).
 */
export async function settleCall(
  ctx: Ctx,
  callId: string,
  call: CallResult<unknown>,
  prices?: ModelPrices,
): Promise<void> {
  const usage = call.ok ? call.answer.usage : call.failure.usage;
  const outcome: ModelCallOutcome = call.ok ? 'ok' : call.failure.outcome;
  const settled = one(
    await ctx.tx<{ settled: boolean }[]>`
      select nett.ai_settle_call(${callId}, ${outcome}, ${call.latencyMs}, ${usage?.inputTokens ?? 0},
                                 ${usage?.outputTokens ?? 0}, ${costOf(call, prices)},
                                 ${call.ok ? null : call.failure.errorCode}, ${usage?.model ?? null}) as settled`,
  );
  if (!settled.settled) throw new Error('a model call was settled twice, or was never reserved');
}
