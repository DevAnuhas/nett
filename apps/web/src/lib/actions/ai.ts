'use server';

import { refresh } from 'next/cache';
import { z } from 'zod';
import { ai, audit, NettError, openAiPorts } from '@nett/server';
import type {
  ConfirmResult,
  ExplainResult,
  MemoryFact,
  RememberResult,
  UndoResult,
} from '@nett/server/contracts-ai.ts';
import { serverEnv } from '@/env';
import { mutate } from '@/lib/data/mutate';
import type { ActionResult } from '@/lib/data/result';
import { getViewer } from '@/lib/data/viewer';
import { getSql, keepAlive } from '@/lib/server/db';
import { toUiError, uiError } from '@/lib/ui-error';

const WORDS = z.object({
  id: z.uuid(),
  text: z.string().trim().min(1).max(1000),
  version: z.number().int().min(1).optional(),
});
const VERSION = z.object({ proposalId: z.uuid(), version: z.number().int().min(1) });
const REMEMBER = z.object({ proposalId: z.uuid() });
const FACT = z.object({
  factId: z.uuid(),
  fact: z.string().trim().min(1).max(280).optional(),
  split: z
    .object({
      categoryId: z.uuid(),
      myWeight: z.number().int().min(0),
      shares: z.array(z.object({ personId: z.uuid(), weight: z.number().int().min(0) })),
    })
    .nullable()
    .optional(),
});

async function modelAction(input: unknown, kind: 'explain' | 'answer'): Promise<ActionResult<ExplainResult>> {
  const viewer = await getViewer();
  if (viewer.kind === 'fixture') return { ok: false, error: uiError('ai_unavailable') };
  const parsed = WORDS.safeParse(input);
  const sql = getSql();
  const action = kind === 'explain' ? 'web.explain_question' : 'web.answer_proposal';
  if (!parsed.success || (kind === 'answer' && parsed.data.version === undefined)) {
    await keepAlive(
      audit(sql, viewer.actor, { action, outcome: 'denied', detail: { error: 'invalid_input' } }),
    ).catch(() => null);
    return { ok: false, error: uiError('invalid_input') };
  }
  const { actor, now } = viewer;
  const { id, text, version } = parsed.data;
  try {
    const ports = openAiPorts(serverEnv().OPENAI_API_KEY ?? null);
    const call =
      kind === 'explain'
        ? ai.explainQuestion(sql, { actor, audit: { action: 'web.explain_question' } }, ports, {
            questionId: id,
            text,
            now,
          })
        : ai.answerProposal(sql, { actor, audit: { action: 'web.answer_proposal' } }, ports, {
            proposalId: id,
            ...(version === undefined ? {} : { version }),
            text,
            now,
          });
    return { ok: true, data: await keepAlive(call) };
  } catch (error) {
    if (error instanceof NettError && error.code === 'invalid_input' && error.detail?.input === 'bank_text') {
      return {
        ok: false,
        error: uiError('invalid_input', {
          invalid_input: {
            title: 'Use your own words',
            message: error.message,
          },
        }),
      };
    }
    return {
      ok: false,
      error: toUiError(error, {
        conflict: {
          title: 'The question changed',
          message: 'Start a fresh explanation to answer the current question.',
        },
        not_found: {
          title: 'The proposal expired or changed',
          message: 'Start a fresh explanation or choose an answer.',
        },
      }),
    };
  }
}

export async function explainQuestionAction(input: unknown): Promise<ActionResult<ExplainResult>> {
  return modelAction(input, 'explain');
}

export async function answerProposalAction(input: unknown): Promise<ActionResult<ExplainResult>> {
  return modelAction(input, 'answer');
}

function unavailable(): never {
  throw new NettError('ai_unavailable', 'This proposal is unavailable.');
}

export async function confirmProposalAction(input: unknown): Promise<ActionResult<ConfirmResult>> {
  const parsed = VERSION.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const viewer = await getViewer();
  if (viewer.kind === 'fixture') return { ok: false, error: uiError('ai_unavailable') };
  return mutate({
    action: 'confirm_proposal',
    real: async (ctx) => ai.confirmProposal(ctx, parsed.data),
    fixture: unavailable,
    target: (proposal) => ({ type: 'ai_proposal', id: proposal.proposalId }),
  });
}

export async function undoProposalAction(input: unknown): Promise<ActionResult<UndoResult>> {
  const parsed = VERSION.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const viewer = await getViewer();
  if (viewer.kind === 'fixture') return { ok: false, error: uiError('ai_unavailable') };
  const result = await mutate({
    action: 'undo_proposal',
    real: async (ctx) => ai.undoProposal(ctx, parsed.data),
    fixture: unavailable,
    target: (proposal) => ({ type: 'ai_proposal', id: proposal.proposalId }),
  });
  if (result.ok) refresh();
  return result;
}

export async function rememberProposalAction(input: unknown): Promise<ActionResult<RememberResult>> {
  const parsed = REMEMBER.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const viewer = await getViewer();
  if (viewer.kind === 'fixture') return { ok: false, error: uiError('ai_unavailable') };
  return mutate({
    action: 'remember_proposal',
    real: async (ctx) => ai.rememberProposal(ctx, parsed.data),
    fixture: unavailable,
    target: (fact) => ({ type: 'memory_fact', id: fact.id }),
  });
}

export async function updateMemoryFactAction(input: unknown): Promise<ActionResult<MemoryFact>> {
  const parsed = FACT.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const viewer = await getViewer();
  if (viewer.kind === 'fixture') return { ok: false, error: uiError('ai_unavailable') };
  const result = await mutate({
    action: 'update_memory_fact',
    real: async (ctx) => ai.updateMemoryFact(ctx, parsed.data),
    fixture: unavailable,
    target: (fact) => ({ type: 'memory_fact', id: fact.id }),
  });
  if (result.ok) refresh();
  return result;
}

export async function deleteMemoryFactAction(input: unknown): Promise<ActionResult<null>> {
  const id = z.uuid().safeParse(input);
  if (!id.success) return { ok: false, error: uiError('invalid_input') };
  const viewer = await getViewer();
  if (viewer.kind === 'fixture') return { ok: false, error: uiError('ai_unavailable') };
  const result = await mutate({
    action: 'delete_memory_fact',
    real: async (ctx) => {
      await ai.deleteMemoryFact(ctx, { factId: id.data });
      return null;
    },
    fixture: () => null,
  });
  if (result.ok) refresh();
  return result;
}
