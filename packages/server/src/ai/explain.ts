/**
 * Explain and Answer (docs/ai.md §5.1, §6, §10.4; contracts-ai.ts AiUseCases; D-117, D-122). They
 * call OpenAI for up to about 15 s, so no transaction stays open across the call:
 *
 *   1. a short transaction (explain-read.ts): the question or proposal, the gate, everything the
 *      request and the fingerprint need, and the rate, which reserves the call's `ai_calls` row
 *      under the owner's rate lock (so calls in flight count);
 *   2. the model call under its timeout, with no connection held (explain-calls.ts);
 *   3. a short write transaction (explain-write.ts): the proposal, and the call's row settled;
 *   4. the spend, in its own transaction (`nett.ai_record_spend` locks the day's row until it ends).
 *
 * Every model call leaves exactly one `ai_calls` row and its spend, whether it failed, its answer was
 * refused by the validator, or the write was refused (a question closed meanwhile): its reserved row
 * is then settled on its own. Each use-case call writes exactly one audit row under the caller's action
 * (`AiCaller`): ok with counts and enums, or error/denied with the code and the reason or refusal.
 * Never wrap them in `audited(...)`: a retry would call OpenAI again.
 *
 * `ports` may be null (a runtime with no OPENAI_API_KEY): the gate then answers `off`, after the
 * person's own switch and consent, as for any other cause.
 */
import type {
  AiCaller,
  AnswerAuditAction,
  AnswerProposalInput,
  ExplainAuditAction,
  ExplainQuestionInput,
  ExplainResult,
} from '../contracts-ai.ts';
import type { AiPorts } from '../contracts-ai-model.ts';
import type { Actor, Sql } from '../db.ts';
import { audit, isRefusal, withUser } from '../db.ts';
import { aiUnavailableReason, NettError } from '../errors.ts';
import { isUuid } from '../platform/validate.ts';
import { callModel, costOf, EXPLAIN_DEPS, settleCall } from './explain-calls.ts';
import type { CallResult, ExplainDeps } from './explain-calls.ts';
import { prepareAnswer, prepareExplain } from './explain-read.ts';
import type { Prepared } from './explain-read.ts';
import { interpret, writeAnswer, writeExplain } from './explain-write.ts';
import type { Outcome } from './explain-write.ts';
import { explainView } from './proposals.ts';
import { containsPrivateBankText } from './scrub.ts';

/** The person's words: 1 to `max` characters after trimming (§10.2), else `invalid_input`. */
function words(text: unknown, max: number): string {
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (trimmed.length === 0 || trimmed.length > max) {
    throw new NettError(
      'invalid_input',
      `Write what happened in 1 to ${max.toLocaleString('en-US')} characters.`,
    );
  }
  if (containsPrivateBankText(trimmed)) {
    throw new NettError(
      'invalid_input',
      'Describe what happened in your own words. Leave out bank alerts, codes, account numbers and balances.',
    );
  }
  return trimmed;
}

/** The audit detail of a failed call: the code, and the reason or refusal it carried. Never words. */
function errorDetail(error: unknown): Record<string, unknown> {
  if (!(error instanceof NettError)) return { error: 'internal' };
  const reason = aiUnavailableReason(error);
  const refusal = error.detail?.refusal;
  return {
    error: error.code,
    ...(reason === null ? {} : { reason }),
    ...(typeof refusal === 'string' ? { refusal } : {}),
  };
}

/** Runs one call and writes its one audit row (best effort after a failure, as `audited` does). */
async function auditedOnce(
  sql: Sql,
  caller: AiCaller<ExplainAuditAction | AnswerAuditAction>,
  run: () => Promise<{ result: ExplainResult; detail: Record<string, unknown> }>,
): Promise<ExplainResult> {
  const { action } = caller.audit;
  try {
    const { result, detail } = await run();
    await audit(sql, caller.actor, {
      action,
      outcome: 'ok',
      targetType: 'ai_proposal',
      targetId: result.proposalId,
      detail,
    });
    return result;
  } catch (error) {
    await audit(sql, caller.actor, {
      action,
      outcome: isRefusal(error) ? 'denied' : 'error',
      detail: errorDetail(error),
    }).catch(() => null);
    throw error;
  }
}

/** The call's reserved row settled on its own (when the write that would carry it did not happen). */
async function settleAlone(sql: Sql, actor: Actor, call: CallResult, callId: string): Promise<void> {
  await withUser(sql, actor, async (ctx) => settleCall(ctx, callId, call), { now: call.startedAt });
}

type Write = typeof writeExplain;

/** Steps 2 to 4: the call, the validator, the write with its `ai_calls` row, and the spend. */
async function callAndWrite(
  sql: Sql,
  actor: Actor,
  deps: ExplainDeps,
  job: { prepared: Prepared; now: Date; write: Write },
): Promise<{ result: ExplainResult; detail: Record<string, unknown> }> {
  const { prepared, now, write } = job;
  const call = await callModel(prepared.ports, prepared.request, { deps, startedAt: now });
  const saved = await (async (): Promise<{ outcome: Outcome; written: { id: string; version: number } }> => {
    try {
      if (!call.ok) {
        await settleAlone(sql, actor, call, prepared.callId);
        throw call.error;
      }
      const { answer } = call;
      try {
        const outcome = await interpret(prepared, answer.value);
        const written = await withUser(
          sql,
          actor,
          async (ctx) => {
            await settleCall(ctx, prepared.callId, call);
            return write(ctx, prepared, {
              outcome,
              callId: prepared.callId,
              lifetimeMs: deps.settings.proposalLifetimeMs,
            });
          },
          { now },
        );
        return { outcome, written };
      } catch (error) {
        await settleAlone(sql, actor, call, prepared.callId);
        throw error;
      }
    } finally {
      // Start over can remove the owner’s call row while the provider answers. Spend is global
      // and still belongs to this call, even when neither settlement can find an owner row.
      await deps.recordSpend(sql, actor, costOf(call));
    }
  })();
  const { written } = saved;
  const { interpretation } = saved.outcome;
  const result = explainView(
    {
      ...written,
      drafts: interpretation.drafts,
      follow_up: interpretation.followUp,
      remember_offer: interpretation.remember,
    },
    interpretation.understood,
  );
  return {
    result,
    detail: {
      understood: interpretation.understood,
      followUp: interpretation.followUp?.kind ?? null,
      drafts: interpretation.drafts.length,
    },
  };
}

/** Explain and Answer as this module implements them: `ports` may be null (no model: the gate says off). */
export interface ExplainUseCases {
  explainQuestion: (
    sql: Sql,
    caller: AiCaller<ExplainAuditAction>,
    ports: AiPorts | null,
    input: ExplainQuestionInput,
  ) => Promise<ExplainResult>;
  answerProposal: (
    sql: Sql,
    caller: AiCaller<AnswerAuditAction>,
    ports: AiPorts | null,
    input: AnswerProposalInput,
  ) => Promise<ExplainResult>;
}

/** The two use-cases over their seams: production passes EXPLAIN_DEPS, tests pass doubles. */
export function explainUseCases(deps: ExplainDeps): ExplainUseCases {
  return {
    explainQuestion: async (
      sql: Sql,
      caller: AiCaller<ExplainAuditAction>,
      ports: AiPorts | null,
      input: ExplainQuestionInput,
    ): Promise<ExplainResult> =>
      auditedOnce(sql, caller, async () => {
        const now = input.now ?? new Date();
        const text = words(input.text, deps.settings.maxWords);
        if (!isUuid(input.questionId)) throw new NettError('not_found', 'question not found');
        const questionId = input.questionId.toLowerCase();
        const prepared = await withUser(
          sql,
          caller.actor,
          async (ctx) => prepareExplain(ctx, deps, { ports, questionId, words: text }),
          { now },
        );
        return callAndWrite(sql, caller.actor, deps, { prepared, now, write: writeExplain });
      }),
    answerProposal: async (
      sql: Sql,
      caller: AiCaller<AnswerAuditAction>,
      ports: AiPorts | null,
      input: AnswerProposalInput,
    ): Promise<ExplainResult> =>
      auditedOnce(sql, caller, async () => {
        const now = input.now ?? new Date();
        const text = words(input.text, deps.settings.maxWords);
        const prepared = await withUser(
          sql,
          caller.actor,
          async (ctx) => prepareAnswer(ctx, deps, { ports, proposalId: input.proposalId, words: text }),
          { now },
        );
        return callAndWrite(sql, caller.actor, deps, { prepared, now, write: writeAnswer });
      }),
  };
}

/** Explain (`POST /v1/questions/:id/explain`, MCP explain_question) and Answer (`…/answer`, answer_proposal). */
export const { explainQuestion, answerProposal } = explainUseCases(EXPLAIN_DEPS);
