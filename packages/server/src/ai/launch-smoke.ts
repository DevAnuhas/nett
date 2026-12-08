import type { AiPorts, ExplanationRequest } from '../contracts-ai-model.ts';
import { one, withUser } from '../db.ts';
import type { Actor, Sql } from '../db.ts';
import { aiUnavailable } from '../errors.ts';
import { reserveLiveBudget } from './budget.ts';
import { AI_POLICY } from './config.ts';
import { callModel, EXPLAIN_DEPS, settleCall } from './explain-calls.ts';
import { requireAiGate } from './gate.ts';
import { reserveCall } from './rate.ts';

/** One release attempt. The global reservation survives workspace reset and account deletion. */
export const LAUNCH_SMOKE_ID = 'd7dfd86e-8774-4d97-a1f1-24a03fd172d3';

const SAMPLE: ExplanationRequest = {
  explanation: 'This was lunch for me.',
  followUps: [],
  payment: { ref: 't1', descriptor: 'SAMPLE CAFE', amount: '-500.00', date: '2026-12-09' },
  candidates: [],
  people: [],
  categories: [{ ref: 'c1', name: 'Eating out', description: null }],
  facts: [],
  country: 'LK',
  currency: 'LKR',
};

interface SmokeAccounting {
  model: string;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
  outcome: string;
  errorCode: string | null;
}

interface LaunchSmokeResult extends SmokeAccounting {
  status: 'accepted' | 'failed';
  providerModel: string | null;
}

/** Exercise the real Responses adapter and ledger-independent spend path using fixed test data. */
export async function runAiLaunchSmoke(
  sql: Sql,
  ownerId: string,
  ports: AiPorts,
): Promise<LaunchSmokeResult> {
  const actor: Actor = { type: 'system', userId: ownerId };
  const now = new Date();
  await withUser(
    sql,
    actor,
    async (ctx) => {
      await requireAiGate(ctx, ports);
      const callId = await reserveCall(
        ctx,
        EXPLAIN_DEPS.settings,
        AI_POLICY.explainsPerHour,
        LAUNCH_SMOKE_ID,
      );
      const refusal = await reserveLiveBudget(ctx, callId);
      if (refusal !== null) throw aiUnavailable(refusal);
    },
    { now },
  );
  const call = await callModel(ports, SAMPLE, { deps: EXPLAIN_DEPS, startedAt: now });
  await withUser(sql, actor, async (ctx) => settleCall(ctx, LAUNCH_SMOKE_ID, call));
  const accounting = await withUser(
    sql,
    actor,
    async (ctx) =>
      one(
        await ctx.tx<SmokeAccounting[]>`
        select model, input_tokens as "inputTokens", output_tokens as "outputTokens",
          cost_micro_usd as "costMicroUsd", outcome, error_code as "errorCode"
        from nett.ai_calls where id = ${LAUNCH_SMOKE_ID}`,
        'synthetic smoke receipt',
      ),
    { readOnly: true },
  );
  const usage = call.ok ? call.answer.usage : call.failure.usage;
  return {
    status: call.ok ? 'accepted' : 'failed',
    providerModel: usage?.providerModel ?? null,
    ...accounting,
  };
}
