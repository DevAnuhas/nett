/**
 * Routes a question answer from the web. Everything goes through the MCP resolve_question schema,
 * so web and agents share one validator (it includes the `asset_sale` custom answer).
 */
import type { z } from 'zod';
import { inputSchemas } from '@nett/mcp/schemas.ts';

export type ResolveQuestionInput = z.infer<typeof inputSchemas.resolve_question>;

export type RoutedAnswer = { kind: 'answer'; input: ResolveQuestionInput } | { kind: 'invalid' };

export function routeAnswerInput(input: unknown): RoutedAnswer {
  const parsed = inputSchemas.resolve_question.safeParse(input);
  return parsed.success ? { kind: 'answer', input: parsed.data } : { kind: 'invalid' };
}
