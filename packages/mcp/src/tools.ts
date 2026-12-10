/**
 * Tool handlers: each maps validated input to one @nett/server use-case (ARCHITECTURE.md §9) and
 * returns a JSON object (MCP structured content must be an object, so lists are wrapped).
 * Use-cases are injected so the call path can be tested without the engine; production uses the
 * real modules (`defaultUseCases`).
 */
import type { z } from 'zod';
import { accounts, ai, entries, formats, goals, imports, planning, review, transactions } from '@nett/server';
import {
  applyBankFeed,
  getBankFeedStatus,
  listBankFeedHolds,
  previewBankFeed,
} from '@nett/server/bank-feed.ts';
import type { Actor, AiPorts, Ctx, Sql } from '@nett/server';
import type { PdfReader } from '@nett/server/formats/upload.ts';
import type { AccountKind, QuestionAnswer } from '@nett/core/types.ts';
import { decodeBase64 } from './base64.ts';
import { importForAgent, MAX_FILE_BYTES } from './import-statement.ts';
import { setPlanInput } from './plan-input.ts';
import { TOOL_SCOPES, inputSchemas } from './schemas.ts';
import type { ToolName } from './schemas.ts';

export interface UseCases {
  accounts: Pick<typeof accounts, 'getBalances' | 'getPeopleBalances' | 'listAccounts'>;
  transactions: Pick<typeof transactions, 'listTransactions'>;
  planning: Pick<typeof planning, 'getSpending' | 'getSafeToSpend' | 'setPlan'>;
  review: Pick<typeof review, 'getReviewQueue' | 'answerQuestion' | 'answerGroup' | 'addRule' | 'undoRule'>;
  goals: Pick<typeof goals, 'getGoals' | 'getHoldings'>;
  imports: Pick<typeof imports, 'getImportStatus' | 'getImport'>;
  formats: Pick<typeof formats, 'submitStatement'>;
  bankFeed: {
    applyBankFeed: typeof applyBankFeed;
    getBankFeedStatus: typeof getBankFeedStatus;
    listBankFeedHolds: typeof listBankFeedHolds;
    previewBankFeed: typeof previewBankFeed;
  };
  entries: Pick<typeof entries, 'addTransaction' | 'recordCashCount' | 'attachReceipt' | 'settlePerson'>;
  ai: Pick<
    typeof ai,
    | 'listMemory'
    | 'explainQuestion'
    | 'answerProposal'
    | 'confirmProposal'
    | 'undoProposal'
    | 'rememberProposal'
  >;
}

export const defaultUseCases: UseCases = {
  accounts,
  transactions,
  planning,
  review,
  goals,
  imports,
  formats,
  bankFeed: { applyBankFeed, getBankFeedStatus, listBankFeedHolds, previewBankFeed },
  entries,
  ai,
};

/**
 * What each call is validated against: the advertised schema, except set_plan, whose full
 * discriminated union cannot be advertised as one JSON object schema (see plan-input.ts).
 */
export const effectiveSchemas = { ...inputSchemas, set_plan: setPlanInput } satisfies Record<
  ToolName,
  z.ZodType
>;

export type ToolInput<N extends ToolName> = z.output<(typeof effectiveSchemas)[N]>;
export type ToolOutput = Record<string, unknown>;

/**
 * What a tool that audits itself is given instead of a transaction: Explain and Answer call OpenAI
 * for up to about 15 s, so no transaction may stay open around them, and `audited` would retry the
 * call (docs/ai.md §10.4). They write their own one audit row under `mcp.<tool>`. Import reads a
 * PDF through the PDF function, also outside any transaction (import-statement.ts).
 */
export interface OwnCall {
  sql: Sql;
  actor: Actor;
  /** The model, or null when the function has no OPENAI_API_KEY (the gate then answers off). */
  ports: AiPorts | null;
  /** Reads a PDF: the PDF function (statement-files-client.ts), in-process in tests. */
  readPdf: PdfReader;
  now?: Date;
}

interface ToolBase<N extends ToolName> {
  name: N;
  scope: (typeof TOOL_SCOPES)[N];
  /** effectiveSchemas[name]: what the call is validated against before it runs. */
  input: z.ZodType<ToolInput<N>>;
  /** Audit target derived from the output. */
  target?: (output: ToolOutput) => { type: string; id: string } | undefined;
  /** Audit detail derived from the output (counts only: never names, amounts or text). */
  detail?: (output: ToolOutput) => Record<string, unknown>;
}

/** A tool run inside `audited(...)`: one transaction as the agent, one audit row. */
export interface CtxToolDef<N extends ToolName> extends ToolBase<N> {
  run: (ctx: Ctx, input: ToolInput<N>, uc: UseCases) => Promise<ToolOutput>;
}

/** A tool that runs its own transactions and audits itself (OwnCall). */
export interface OwnToolDef<N extends ToolName> extends ToolBase<N> {
  runOwn: (call: OwnCall, input: ToolInput<N>, uc: UseCases) => Promise<ToolOutput>;
}

export type ToolDef<N extends ToolName> = CtxToolDef<N> | OwnToolDef<N>;

const MIME_BY_EXTENSION: Record<string, string> = {
  csv: 'text/csv',
  txt: 'text/plain',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  pdf: 'application/pdf',
};

export function guessStatementMime(fileName: string): string {
  const ext = fileName.toLowerCase().split('.').at(-1) ?? '';
  return MIME_BY_EXTENSION[ext] ?? 'text/plain';
}

function idOf(output: ToolOutput, key: string, type: string): { type: string; id: string } | undefined {
  const value: unknown = output[key];
  if (typeof value === 'string') return { type, id: value };
  if (typeof value === 'object' && value !== null) {
    const id: unknown = Reflect.get(value, 'id') ?? Reflect.get(value, 'importId');
    if (typeof id === 'string') return { type, id };
  }
  return undefined;
}

/** The length of an array field of the output (0 when it is not an array). */
function countOf(output: ToolOutput, key: string): number {
  const value: unknown = output[key];
  return Array.isArray(value) ? value.length : 0;
}

const NAMED_KINDS: readonly AccountKind[] = ['expense', 'income', 'person'];

/** The tools that audit themselves (OwnCall); every other tool runs inside `audited`. */
type OwnTools = 'explain_question' | 'answer_proposal' | 'import_statement';

type Registry = { [N in ToolName]: N extends OwnTools ? OwnToolDef<N> : CtxToolDef<N> };

export const TOOLS: Registry = {
  preview_bank_feed: {
    name: 'preview_bank_feed',
    scope: TOOL_SCOPES.preview_bank_feed,
    input: effectiveSchemas.preview_bank_feed,
    run: async (ctx, input, uc) => ({ ...(await uc.bankFeed.previewBankFeed(ctx, input)) }),
  },
  apply_bank_feed: {
    name: 'apply_bank_feed',
    scope: TOOL_SCOPES.apply_bank_feed,
    input: effectiveSchemas.apply_bank_feed,
    run: async (ctx, input, uc) => ({ ...(await uc.bankFeed.applyBankFeed(ctx, input)) }),
    target: (output) => idOf(output, 'batchId', 'bank_feed_batch'),
  },
  get_bank_feed_status: {
    name: 'get_bank_feed_status',
    scope: TOOL_SCOPES.get_bank_feed_status,
    input: effectiveSchemas.get_bank_feed_status,
    run: async (ctx, input, uc) => ({ ...(await uc.bankFeed.getBankFeedStatus(ctx, input.batchId)) }),
    target: (output) => idOf(output, 'batchId', 'bank_feed_batch'),
  },
  get_balances: {
    name: 'get_balances',
    scope: TOOL_SCOPES.get_balances,
    input: effectiveSchemas.get_balances,
    run: async (ctx, _input, uc) => {
      const money = await uc.accounts.getBalances(ctx);
      const named = await uc.accounts.listAccounts(ctx, { kinds: [...NAMED_KINDS] });
      const pick = (kind: AccountKind) =>
        named.filter((a) => a.kind === kind && !a.archived).map((a) => ({ id: a.id, name: a.name }));
      return {
        accounts: money,
        categories: pick('expense'),
        incomeSources: pick('income'),
        people: pick('person'),
      };
    },
  },
  list_transactions: {
    name: 'list_transactions',
    scope: TOOL_SCOPES.list_transactions,
    input: effectiveSchemas.list_transactions,
    run: async (ctx, input, uc) => ({ ...(await uc.transactions.listTransactions(ctx, input)) }),
  },
  get_spending: {
    name: 'get_spending',
    scope: TOOL_SCOPES.get_spending,
    input: effectiveSchemas.get_spending,
    run: async (ctx, input, uc) => ({ ...(await uc.planning.getSpending(ctx, input)) }),
  },
  get_review_queue: {
    name: 'get_review_queue',
    scope: TOOL_SCOPES.get_review_queue,
    input: effectiveSchemas.get_review_queue,
    run: async (ctx, input, uc) => {
      const queue = await uc.review.getReviewQueue(ctx, { limit: input.limit });
      if (input.includeBankFeed !== true) return { ...queue };
      const bankFeedHolds = await uc.bankFeed.listBankFeedHolds(ctx, input.limit);
      return { ...queue, bankFeedHolds };
    },
  },
  get_people_balances: {
    name: 'get_people_balances',
    scope: TOOL_SCOPES.get_people_balances,
    input: effectiveSchemas.get_people_balances,
    run: async (ctx, _input, uc) => ({ people: await uc.accounts.getPeopleBalances(ctx) }),
  },
  get_safe_to_spend: {
    name: 'get_safe_to_spend',
    scope: TOOL_SCOPES.get_safe_to_spend,
    input: effectiveSchemas.get_safe_to_spend,
    run: async (ctx, _input, uc) => ({ ...(await uc.planning.getSafeToSpend(ctx)) }),
  },
  get_goals: {
    name: 'get_goals',
    scope: TOOL_SCOPES.get_goals,
    input: effectiveSchemas.get_goals,
    run: async (ctx, _input, uc) => ({ goals: await uc.goals.getGoals(ctx) }),
  },
  get_holdings: {
    name: 'get_holdings',
    scope: TOOL_SCOPES.get_holdings,
    input: effectiveSchemas.get_holdings,
    run: async (ctx, _input, uc) => ({ holdings: await uc.goals.getHoldings(ctx) }),
  },
  get_import_status: {
    name: 'get_import_status',
    scope: TOOL_SCOPES.get_import_status,
    input: effectiveSchemas.get_import_status,
    run: async (ctx, input, uc) =>
      input.importId === undefined
        ? { ...(await uc.imports.getImportStatus(ctx, { limit: input.limit })) }
        : { import: await uc.imports.getImport(ctx, input.importId) },
  },
  list_memory: {
    name: 'list_memory',
    scope: TOOL_SCOPES.list_memory,
    input: effectiveSchemas.list_memory,
    run: async (ctx, _input, uc) => ({ facts: await uc.ai.listMemory(ctx) }),
    detail: (output) => ({ count: countOf(output, 'facts') }),
  },
  add_transaction: {
    name: 'add_transaction',
    scope: TOOL_SCOPES.add_transaction,
    input: effectiveSchemas.add_transaction,
    run: async (ctx, input, uc) => ({
      transaction: await uc.entries.addTransaction(ctx, { ...input, source: 'agent' }),
    }),
    target: (output) => idOf(output, 'transaction', 'transaction'),
  },
  resolve_question: {
    name: 'resolve_question',
    scope: TOOL_SCOPES.resolve_question,
    input: effectiveSchemas.resolve_question,
    run: async (ctx, input, uc) => {
      const answer: QuestionAnswer =
        input.custom === undefined
          ? {
              optionId: input.optionId ?? '',
              saveAsRule: input.saveAsRule,
              cashCountedMinor: input.cashCountedMinor,
              confirmNotDuplicate: input.confirmNotDuplicate,
            }
          : { custom: input.custom, saveAsRule: input.saveAsRule };
      return { ...(await uc.review.answerQuestion(ctx, { questionId: input.questionId, answer })) };
    },
    target: (output) => idOf(output, 'questionId', 'question'),
  },
  resolve_group: {
    name: 'resolve_group',
    scope: TOOL_SCOPES.resolve_group,
    input: effectiveSchemas.resolve_group,
    run: async (ctx, input, uc) => {
      // A group answer always saves its rule; there is no saveAsRule to send.
      const answer: QuestionAnswer =
        input.custom === undefined ? { optionId: input.optionId ?? '' } : { custom: input.custom };
      // An option is resolved against the question it was read from (ids are positions).
      const seen = input.questionId === undefined ? {} : { questionId: input.questionId };
      return { ...(await uc.review.answerGroup(ctx, { groupKey: input.groupKey, ...seen, answer })) };
    },
    target: (output) => idOf(output, 'rule', 'rule'),
    detail: (output) => ({ count: countOf(output, 'resolvedQuestionIds') }),
  },
  add_rule: {
    name: 'add_rule',
    scope: TOOL_SCOPES.add_rule,
    input: effectiveSchemas.add_rule,
    run: async (ctx, input, uc) => ({
      rule: await uc.review.addRule(ctx, { ...input, createdVia: 'agent' }),
    }),
    target: (output) => idOf(output, 'rule', 'rule'),
  },
  undo_rule: {
    name: 'undo_rule',
    scope: TOOL_SCOPES.undo_rule,
    input: effectiveSchemas.undo_rule,
    run: async (ctx, input, uc) => ({ ...(await uc.review.undoRule(ctx, input.ruleId)) }),
    target: (output) => idOf(output, 'ruleId', 'rule'),
  },
  import_statement: {
    name: 'import_statement',
    scope: TOOL_SCOPES.import_statement,
    input: effectiveSchemas.import_statement,
    runOwn: async (call, input, uc) => ({
      import: await importForAgent(
        call,
        { ...input, mimeType: input.mimeType ?? guessStatementMime(input.fileName) },
        uc.formats.submitStatement,
      ),
    }),
    target: (output) => idOf(output, 'import', 'statement_import'),
  },
  record_cash_count: {
    name: 'record_cash_count',
    scope: TOOL_SCOPES.record_cash_count,
    input: effectiveSchemas.record_cash_count,
    run: async (ctx, input, uc) => ({ ...(await uc.entries.recordCashCount(ctx, input)) }),
    target: (output) => idOf(output, 'countId', 'cash_count'),
  },
  attach_receipt: {
    name: 'attach_receipt',
    scope: TOOL_SCOPES.attach_receipt,
    input: effectiveSchemas.attach_receipt,
    run: async (ctx, input, uc) => ({
      ...(await uc.entries.attachReceipt(ctx, {
        bytes: decodeBase64(input.imageBase64, MAX_FILE_BYTES),
        mimeType: input.mimeType,
        fileName: input.fileName,
        extracted: input.extracted,
        transactionId: input.transactionId,
        accountId: input.accountId,
        via: 'mcp',
        confirmNotDuplicate: input.confirmNotDuplicate,
      })),
    }),
    target: (output) => idOf(output, 'transactionId', 'transaction'),
  },
  settle_person: {
    name: 'settle_person',
    scope: TOOL_SCOPES.settle_person,
    input: effectiveSchemas.settle_person,
    run: async (ctx, input, uc) => ({ transaction: await uc.entries.settlePerson(ctx, input) }),
    target: (output) => idOf(output, 'transaction', 'transaction'),
  },
  set_plan: {
    name: 'set_plan',
    scope: TOOL_SCOPES.set_plan,
    input: effectiveSchemas.set_plan,
    run: async (ctx, input, uc) => ({ plan: await uc.planning.setPlan(ctx, input) }),
  },
  explain_question: {
    name: 'explain_question',
    scope: TOOL_SCOPES.explain_question,
    input: effectiveSchemas.explain_question,
    runOwn: async (call, input, uc) => ({
      ...(await uc.ai.explainQuestion(
        call.sql,
        { actor: call.actor, audit: { action: 'mcp.explain_question' } },
        call.ports,
        { questionId: input.questionId, text: input.text, now: call.now },
      )),
    }),
  },
  answer_proposal: {
    name: 'answer_proposal',
    scope: TOOL_SCOPES.answer_proposal,
    input: effectiveSchemas.answer_proposal,
    runOwn: async (call, input, uc) => ({
      ...(await uc.ai.answerProposal(
        call.sql,
        { actor: call.actor, audit: { action: 'mcp.answer_proposal' } },
        call.ports,
        {
          proposalId: input.proposalId,
          text: input.text,
          now: call.now,
          version: input.version,
        },
      )),
    }),
  },
  confirm_proposal: {
    name: 'confirm_proposal',
    scope: TOOL_SCOPES.confirm_proposal,
    input: effectiveSchemas.confirm_proposal,
    run: async (ctx, input, uc) => ({
      ...(await uc.ai.confirmProposal(ctx, {
        proposalId: input.proposalId,
        ...(input.version === undefined ? {} : { version: input.version }),
      })),
    }),
    target: (output) => idOf(output, 'proposalId', 'ai_proposal'),
    detail: (output) => ({ created: countOf(output, 'created'), changed: countOf(output, 'changed') }),
  },
  undo_proposal: {
    name: 'undo_proposal',
    scope: TOOL_SCOPES.undo_proposal,
    input: effectiveSchemas.undo_proposal,
    run: async (ctx, input, uc) => ({ ...(await uc.ai.undoProposal(ctx, input)) }),
    target: (output) => idOf(output, 'proposalId', 'ai_proposal'),
    detail: (output) => ({ undone: output.undone === true }),
  },
  remember_proposal: {
    name: 'remember_proposal',
    scope: TOOL_SCOPES.remember_proposal,
    input: effectiveSchemas.remember_proposal,
    run: async (ctx, input, uc) => ({ ...(await uc.ai.rememberProposal(ctx, input)) }),
    target: (output) => idOf(output, 'id', 'memory_fact'),
    detail: (output) => ({ replaced: output.replaced !== null && output.replaced !== undefined }),
  },
};

export function isToolName(name: string): name is ToolName {
  return Object.hasOwn(TOOLS, name);
}

/** A validated call, ready to run: inside `audited` (ctx), or on its own (own: it audits itself). */
export type ReadyRun =
  | { own: false; run: (ctx: Ctx, uc: UseCases) => Promise<ToolOutput> }
  | { own: true; run: (call: OwnCall, uc: UseCases) => Promise<ToolOutput> };

/** A tool with its input type erased: validate first (so failures can be audited), then run. */
export interface PreparedTool {
  name: ToolName;
  scope: 'read' | 'read_write';
  target?: (output: ToolOutput) => { type: string; id: string } | undefined;
  detail?: (output: ToolOutput) => Record<string, unknown>;
  prepare: (raw: unknown) => { ok: true; ready: ReadyRun } | { ok: false; issues: z.core.$ZodIssue[] };
}

function erase<N extends ToolName>(def: ToolDef<N>): PreparedTool {
  return {
    name: def.name,
    scope: def.scope,
    target: def.target,
    detail: def.detail,
    prepare: (raw) => {
      const parsed = def.input.safeParse(raw ?? {});
      if (!parsed.success) return { ok: false, issues: parsed.error.issues };
      const input = parsed.data;
      if ('runOwn' in def) {
        return { ok: true, ready: { own: true, run: async (call, uc) => def.runOwn(call, input, uc) } };
      }
      return { ok: true, ready: { own: false, run: async (ctx, uc) => def.run(ctx, input, uc) } };
    },
  };
}

const PREPARED: Record<ToolName, PreparedTool> = {
  preview_bank_feed: erase(TOOLS.preview_bank_feed),
  apply_bank_feed: erase(TOOLS.apply_bank_feed),
  get_bank_feed_status: erase(TOOLS.get_bank_feed_status),
  get_balances: erase(TOOLS.get_balances),
  list_transactions: erase(TOOLS.list_transactions),
  get_spending: erase(TOOLS.get_spending),
  get_review_queue: erase(TOOLS.get_review_queue),
  get_people_balances: erase(TOOLS.get_people_balances),
  get_safe_to_spend: erase(TOOLS.get_safe_to_spend),
  get_goals: erase(TOOLS.get_goals),
  get_holdings: erase(TOOLS.get_holdings),
  get_import_status: erase(TOOLS.get_import_status),
  list_memory: erase(TOOLS.list_memory),
  add_transaction: erase(TOOLS.add_transaction),
  resolve_question: erase(TOOLS.resolve_question),
  resolve_group: erase(TOOLS.resolve_group),
  add_rule: erase(TOOLS.add_rule),
  undo_rule: erase(TOOLS.undo_rule),
  import_statement: erase(TOOLS.import_statement),
  record_cash_count: erase(TOOLS.record_cash_count),
  attach_receipt: erase(TOOLS.attach_receipt),
  settle_person: erase(TOOLS.settle_person),
  set_plan: erase(TOOLS.set_plan),
  explain_question: erase(TOOLS.explain_question),
  answer_proposal: erase(TOOLS.answer_proposal),
  confirm_proposal: erase(TOOLS.confirm_proposal),
  undo_proposal: erase(TOOLS.undo_proposal),
  remember_proposal: erase(TOOLS.remember_proposal),
};

export function preparedTool(name: ToolName): PreparedTool {
  return PREPARED[name];
}

/** Every tool name, in registry order. */
export const TOOL_NAMES: readonly ToolName[] = Object.keys(TOOLS).filter((name) => isToolName(name));
