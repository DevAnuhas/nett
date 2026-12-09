/**
 * MCP tool contract: names, scopes and input schemas. Pinned — docs/ARCHITECTURE.md §9.
 * Handlers live in tools.ts (platform builder) and call @nett/server use-cases only.
 * Descriptions must let an agent use each tool with no other docs: say what it returns, units
 * (amounts are integer minor units: 125000 = Rs 1,250.00), and when to use it.
 *
 * Not exposed, by design: deleting originals, editing confirmed statement rows, changing checkpoints,
 * and editing or deleting what Nett remembers, the AI switch and consent (the person's own choices,
 * docs/ai.md §10.5). explain_question and answer_proposal send the agent's text to OpenAI, as the
 * person's own words would be (their descriptions say so).
 */
import { z } from 'zod';
import { bankFeedApply, bankFeedBatch, bankFeedStatus } from '@nett/server/bank-feed-input.ts';
import { uuid } from './uuid.ts';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, 'YYYY-MM-DD');
const currency = z.string().regex(/^[A-Z]{3}$/u, 'ISO 4217, e.g. LKR');
const minor = z.number().int().refine(Number.isSafeInteger, 'safe integer');
const money = z.object({ minor, currency });

/** The person's words, as Explain and Answer take them: 1-1,000 characters after trimming. */
const words = z.string().trim().min(1).max(1000);
const version = z.number().int().min(1);

const categorizeAction = z.object({ type: z.literal('categorize'), categoryId: uuid });
const personAction = z.object({ type: z.literal('person'), personId: uuid });
const splitAction = z.object({
  type: z.literal('split'),
  categoryId: uuid,
  myWeight: z.number().int().min(0),
  shares: z
    .array(z.object({ personId: uuid, weight: z.number().int().min(1) }))
    .min(1)
    .max(12),
});
const transferAction = z.object({ type: z.literal('transfer'), toAccountId: uuid });
const incomeAction = z.object({ type: z.literal('income'), incomeAccountId: uuid });
const tagAction = z.object({ type: z.literal('tag'), projectId: uuid });
/** The answers a rule can be saved from (and so the only answers a whole group can take). */
const classifyingActions = [
  categorizeAction,
  personAction,
  splitAction,
  transferAction,
  incomeAction,
] as const;
const ruleAction = z.discriminatedUnion('type', [...classifyingActions, tagAction]);

/** An answer is exactly one of an option of the question or a custom classification. */
function exactlyOneAnswer(v: { optionId?: string; custom?: unknown }): boolean {
  return (v.optionId === undefined) !== (v.custom === undefined);
}
const ONE_ANSWER = 'give exactly one of optionId or custom';

export const TOOL_SCOPES = {
  get_balances: 'read',
  list_transactions: 'read',
  get_spending: 'read',
  get_review_queue: 'read',
  get_people_balances: 'read',
  get_safe_to_spend: 'read',
  get_goals: 'read',
  get_holdings: 'read',
  get_import_status: 'read',
  preview_bank_feed: 'read',
  get_bank_feed_status: 'read',
  list_memory: 'read',
  add_transaction: 'read_write',
  resolve_question: 'read_write',
  resolve_group: 'read_write',
  add_rule: 'read_write',
  undo_rule: 'read_write',
  import_statement: 'read_write',
  apply_bank_feed: 'read_write',
  record_cash_count: 'read_write',
  attach_receipt: 'read_write',
  settle_person: 'read_write',
  set_plan: 'read_write',
  explain_question: 'read_write',
  answer_proposal: 'read_write',
  confirm_proposal: 'read_write',
  undo_proposal: 'read_write',
  remember_proposal: 'read_write',
} as const;
export type ToolName = keyof typeof TOOL_SCOPES;

export const inputSchemas = {
  preview_bank_feed: bankFeedBatch,
  apply_bank_feed: bankFeedApply,
  get_bank_feed_status: bankFeedStatus,
  get_balances: z.object({}),
  list_transactions: z.object({
    accountId: uuid.optional(),
    categoryId: uuid.optional(),
    personId: uuid.optional(),
    projectId: uuid.optional(),
    state: z.array(z.enum(['estimated', 'confirmed', 'needs_review', 'void'])).optional(),
    from: date.optional(),
    to: date.optional(),
    search: z.string().max(80).optional(),
    limit: z.number().int().min(1).max(200).default(50),
    cursor: z.string().max(200).optional(),
  }),
  get_spending: z.object({
    from: date.optional(),
    to: date.optional(),
    groupBy: z.enum(['category', 'merchant', 'project', 'day']).default('category'),
    includeProjects: z.boolean().default(false),
  }),
  get_review_queue: z.object({
    limit: z.number().int().min(1).max(50).default(20),
    includeBankFeed: z.boolean().optional(),
  }),
  get_people_balances: z.object({}),
  get_safe_to_spend: z.object({}),
  get_goals: z.object({}),
  get_holdings: z.object({}),
  get_import_status: z.object({
    importId: uuid.optional(),
    limit: z.number().int().min(1).max(50).default(10),
  }),
  list_memory: z.object({}),

  add_transaction: z.object({
    amount: money.refine((m) => m.minor > 0, 'positive'),
    direction: z.enum(['out', 'in']),
    description: z.string().min(1).max(200),
    date: date.optional(),
    accountId: uuid.optional(),
    categoryId: uuid.optional(),
    incomeAccountId: uuid.optional(),
    personId: uuid.optional(),
    split: z
      .object({
        categoryId: uuid,
        myWeight: z.number().int().min(0),
        shares: z
          .array(z.object({ personId: uuid, weight: z.number().int().min(1) }))
          .min(1)
          .max(12),
      })
      .optional(),
    projectId: uuid.optional(),
    merchant: z.string().max(120).optional(),
    note: z.string().max(500).optional(),
    confirmNotDuplicate: z.boolean().optional(),
  }),
  resolve_question: z
    .object({
      questionId: uuid,
      optionId: z.string().max(20).optional(),
      custom: z
        .discriminatedUnion('type', [
          ...classifyingActions,
          z.object({ type: z.literal('asset_sale') }),
          z.object({ type: z.literal('void'), reason: z.string().min(1).max(200) }),
        ])
        .optional(),
      cashCountedMinor: minor.optional(),
      saveAsRule: z.boolean().optional(),
      confirmNotDuplicate: z.boolean().optional(),
    })
    .refine(exactlyOneAnswer, ONE_ANSWER),
  resolve_group: z
    .object({
      groupKey: z.string().min(1).max(300),
      questionId: uuid.optional(),
      optionId: z.string().max(20).optional(),
      custom: z.discriminatedUnion('type', [...classifyingActions]).optional(),
    })
    .refine(exactlyOneAnswer, ONE_ANSWER)
    .refine(
      (v) => v.optionId === undefined || v.questionId !== undefined,
      "an optionId needs questionId: the group's representativeQuestionId it was read from",
    ),
  add_rule: z.object({
    accountId: uuid.nullable().optional(),
    matchField: z.enum(['description', 'merchant']),
    matchOp: z.enum(['contains', 'starts_with', 'equals']),
    pattern: z.string().min(2).max(120),
    direction: z.enum(['debit', 'credit', 'any']).default('any'),
    amountMinMinor: minor.optional(),
    amountMaxMinor: minor.optional(),
    action: ruleAction,
    applyToExisting: z.boolean().default(true),
  }),
  undo_rule: z.object({ ruleId: uuid }),
  import_statement: z.object({
    fileName: z.string().min(1).max(200),
    contentBase64: z.string().min(1).max(7_000_000),
    mimeType: z.string().max(120).optional(),
    accountId: uuid.optional(),
  }),
  record_cash_count: z.object({
    countedMinor: minor.refine((n) => n >= 0, 'non-negative'),
    accountId: uuid.optional(),
  }),
  attach_receipt: z.object({
    imageBase64: z.string().min(1).max(7_000_000),
    mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']),
    fileName: z.string().max(200).optional(),
    transactionId: uuid.optional(),
    accountId: uuid.optional(),
    extracted: z
      .object({
        merchant: z.string().max(120).optional(),
        date: date.optional(),
        total: money.optional(),
        categoryId: uuid.optional(),
        items: z
          .array(z.object({ label: z.string().max(120), amount: money.optional() }))
          .max(100)
          .optional(),
        note: z.string().max(500).optional(),
      })
      .optional(),
    confirmNotDuplicate: z.boolean().optional(),
  }),
  settle_person: z.object({
    personId: uuid,
    amount: money.refine((m) => m.minor > 0, 'positive'),
    direction: z.enum(['they_paid_me', 'i_paid_them']),
    accountId: uuid,
    date: date.optional(),
    note: z.string().max(500).optional(),
    confirmNotDuplicate: z.boolean().optional(),
  }),
  set_plan: z.looseObject({
    // Mirrors SetPlanInput in packages/server/src/contracts.ts; validated in depth by the use-case.
    section: z.enum([
      'savings',
      'reserved',
      'income',
      'cap',
      'shared_bill',
      'goal',
      'holding',
      'holding_price',
      'project',
      'savings_decision',
    ]),
  }),
  explain_question: z.object({ questionId: uuid, text: words }),
  answer_proposal: z.object({ proposalId: uuid, text: words, version }),
  confirm_proposal: z.object({ proposalId: uuid, version: version.optional() }),
  undo_proposal: z.object({ proposalId: uuid, version }),
  remember_proposal: z.object({ proposalId: uuid }),
} satisfies Record<ToolName, z.ZodType>;
