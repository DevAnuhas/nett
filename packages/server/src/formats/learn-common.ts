/**
 * What every learning call shares (docs/learned-formats.md §6, D-131): the seams (the switch, the
 * gate, the spend reservation, the request builder), the reservation itself, and the audit detail of a failure.
 */
import type { AiPorts } from '../contracts-ai-model.ts';
import type { Ctx } from '../db.ts';
import { aiUnavailable, aiUnavailableReason, NettError } from '../errors.ts';
import { reserveLiveBudget } from '../ai/budget.ts';
import { requireAiGate } from '../ai/gate.ts';
import { FORMAT_SETTINGS, formatLearningOn } from './config.ts';
import type { FormatSettings } from './config.ts';
import { statementLayoutRequest } from './payload.ts';
import { reserveFormatCall } from './rate.ts';
import type { FormatKind } from './rate.ts';

/** What learning needs from outside the use-case: real in production, doubles in tests. */
export interface LearnDeps {
  /** The switch tied to the disclosure (config.ts). */
  on: () => boolean;
  gate: (ctx: Ctx, ports: AiPorts | null) => Promise<AiPorts>;
  reserveBudget: typeof reserveLiveBudget;
  settings: FormatSettings;
  clock: () => number;
  /** Builds the request from the masked sample (payload.ts); a dependency so tests can watch it never runs. */
  buildRequest: typeof statementLayoutRequest;
}

export const LEARN_DEPS: LearnDeps = {
  on: () => formatLearningOn(),
  gate: async (ctx, ports) => requireAiGate(ctx, ports),
  reserveBudget: reserveLiveBudget,
  settings: FORMAT_SETTINGS,
  clock: () => Date.now(),
  buildRequest: statementLayoutRequest,
};

/**
 * Reserves the call's `ai_calls` row under the day's learning rate, then its spend against the cap.
 * Throwing rolls the reservation back with the caller's transaction: a refused call leaves no row.
 */
export async function reserveLearning(ctx: Ctx, deps: LearnDeps, kind: FormatKind): Promise<string> {
  const callId = await reserveFormatCall(ctx, kind);
  const refusal = await deps.reserveBudget(ctx, callId);
  if (refusal === 'off' || refusal === 'cap') throw aiUnavailable(refusal);
  return callId;
}

/** A failed learning call's audit detail: the code and the reason, never content. */
export function learnErrorDetail(error: unknown): Record<string, unknown> {
  if (!(error instanceof NettError)) return { error: 'internal' };
  const reason = aiUnavailableReason(error);
  return { error: error.code, ...(reason === null ? {} : { reason }) };
}
