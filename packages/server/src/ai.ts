/**
 * The AI use-cases (contracts-ai.ts AiUseCases, docs/ai.md §10), held to that type by
 * test/unit/ai-contract.test.ts. Names match the MCP tools and the app API's audit actions.
 *
 * Phase B1: memory (list, edit, delete). Phase B2 adds explain, answer, confirm, undo and remember,
 * each through the gate (ai/gate.ts requireAiGate) before any model call.
 */
export { deleteMemoryFact, listMemory, updateMemoryFact } from './ai/memory.ts';
