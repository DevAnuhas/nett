/**
 * The AI use-cases (contracts-ai.ts AiUseCases, docs/ai.md §10), held to that type by
 * test/unit/ai-contract.test.ts. Names match the MCP tools and the app API's audit actions.
 *
 * - Phase B1: memory (list, edit, delete).
 * - Phase B2: explain and answer (through the gate, ai/gate.ts, before any model call; they take
 *   `sql`, never a Ctx, and audit themselves), confirm, undo and remember.
 */
export { answerProposal, explainQuestion } from './ai/explain.ts';
export { confirmProposal } from './ai/confirm.ts';
export { undoProposal } from './ai/undo.ts';
export { rememberProposal } from './ai/remember.ts';
export { deleteMemoryFact, listMemory, updateMemoryFact } from './ai/memory.ts';
