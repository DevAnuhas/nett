/**
 * Routes a question answer from the web. Everything the MCP resolve_question schema accepts goes
 * straight to review.answerQuestion (one shape for web and agents).
 *
 * ADAPTER, remove at merge: a bare `{ type: 'asset_sale' }` custom answer is not in that schema
 * yet; it is routed separately so the UI can ship before the engine change lands. Once the schema
 * accepts it, the first branch wins and the second is dead code.
 */
import { z } from 'zod';
import { inputSchemas } from '@nett/mcp/schemas.ts';

export type ResolveQuestionInput = z.infer<typeof inputSchemas.resolve_question>;

const ASSET_SALE_INPUT = z.strictObject({
  questionId: z.uuid(),
  custom: z.strictObject({ type: z.literal('asset_sale') }),
  saveAsRule: z.boolean().optional(),
});

export type RoutedAnswer =
  | { kind: 'answer'; input: ResolveQuestionInput }
  | { kind: 'asset_sale'; questionId: string }
  | { kind: 'invalid' };

export function routeAnswerInput(input: unknown): RoutedAnswer {
  const parsed = inputSchemas.resolve_question.safeParse(input);
  if (parsed.success) return { kind: 'answer', input: parsed.data };
  const sale = ASSET_SALE_INPUT.safeParse(input);
  return sale.success ? { kind: 'asset_sale', questionId: sale.data.questionId } : { kind: 'invalid' };
}
