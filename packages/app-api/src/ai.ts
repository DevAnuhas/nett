/** The iPhone's AI routes, backed by the same operations as web and MCP (docs/ai.md §10). */
import { ai } from '@nett/server';
import { MAX_FACT_LENGTH } from '@nett/server/ai/memory.ts';
import { parseRememberedSplit } from '@nett/server/ai/memory-split.ts';
import { requireId } from '@nett/server/platform/validate.ts';
import { z } from 'zod';
import { parseWith } from './errors.ts';
import { noInput, own, read, write } from './routes.ts';
import type { Call, Route } from './routes.ts';

// The shared server use-cases bound text in UTF-16 units, as do the corresponding Swift forms.
const explanation = z.strictObject({
  text: z
    .string()
    .trim()
    .min(1)
    .refine((text) => text.length <= 1000, 'Keep it to 1,000 characters.'),
});
const version = z.number().int().min(1);
const answer = explanation.extend({ version: version.optional() });
const proposalVersion = z.strictObject({ version });
const memoryPatch = z
  .strictObject({
    fact: z
      .string()
      .trim()
      .min(1)
      .refine((fact) => fact.length <= MAX_FACT_LENGTH, `Keep it to ${MAX_FACT_LENGTH} characters.`)
      .optional(),
    split: z.unknown().optional(),
  })
  .refine((patch) => patch.fact !== undefined || patch.split !== undefined, 'Change the fact or its split.');

function id(call: Call): string {
  return requireId(call.params.id, 'item');
}

export const AI_ROUTES: readonly Route[] = [
  read({
    pattern: '/v1/memory',
    parse: noInput,
    run: async (ctx) => ({ facts: await ai.listMemory(ctx) }),
  }),
  own({
    method: 'POST',
    pattern: '/v1/questions/:id/explain',
    action: 'app.explain_question',
    parse: (call) => ({ questionId: id(call), ...parseWith(explanation, call.body) }),
    run: async (env, input) =>
      (env.services.explanationUseCases ?? ai).explainQuestion(
        env.sql,
        { actor: env.actor, audit: { action: 'app.explain_question' } },
        env.services.ai ?? null,
        { ...input, now: env.now },
      ),
  }),
  own({
    method: 'POST',
    pattern: '/v1/proposals/:id/answer',
    action: 'app.answer_proposal',
    parse: (call) => ({ proposalId: id(call), ...parseWith(answer, call.body) }),
    run: async (env, input) =>
      (env.services.explanationUseCases ?? ai).answerProposal(
        env.sql,
        { actor: env.actor, audit: { action: 'app.answer_proposal' } },
        env.services.ai ?? null,
        { ...input, now: env.now },
      ),
  }),
  write({
    method: 'POST',
    pattern: '/v1/proposals/:id/confirm',
    name: 'confirm_proposal',
    parse: (call) => ({ proposalId: id(call), ...parseWith(proposalVersion, call.body) }),
    run: ai.confirmProposal,
    target: (result) => ({ type: 'ai_proposal', id: result.proposalId }),
    detail: (result) => ({ created: result.created.length, changed: result.changed.length }),
  }),
  write({
    method: 'POST',
    pattern: '/v1/proposals/:id/undo',
    name: 'undo_proposal',
    parse: (call) => ({ proposalId: id(call), ...parseWith(proposalVersion, call.body) }),
    run: ai.undoProposal,
    target: (result) => ({ type: 'ai_proposal', id: result.proposalId }),
    detail: (result) => ({ undone: result.undone }),
  }),
  write({
    method: 'POST',
    pattern: '/v1/proposals/:id/remember',
    name: 'remember_proposal',
    body: 'none',
    parse: (call) => ({ proposalId: id(call) }),
    run: ai.rememberProposal,
    target: (result) => ({ type: 'memory_fact', id: result.id }),
    detail: (result) => ({ replaced: result.replaced !== null }),
  }),
  write({
    method: 'PATCH',
    pattern: '/v1/memory/:id',
    name: 'update_memory_fact',
    parse: (call) => {
      const { fact, split } = parseWith(memoryPatch, call.body);
      return {
        factId: id(call),
        fact,
        split: split === null || split === undefined ? split : parseRememberedSplit(split),
      };
    },
    run: ai.updateMemoryFact,
    target: (result) => ({ type: 'memory_fact', id: result.id }),
  }),
  write({
    method: 'DELETE',
    pattern: '/v1/memory/:id',
    name: 'delete_memory_fact',
    body: 'none',
    noContent: true,
    parse: (call) => ({ factId: id(call) }),
    run: async (ctx, input) => {
      await ai.deleteMemoryFact(ctx, input);
      return input;
    },
    target: (result) => ({ type: 'memory_fact', id: result.factId }),
  }),
];
