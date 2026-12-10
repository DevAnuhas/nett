/**
 * Input schemas of the app API. Where an MCP tool takes the same input, its schema is reused
 * (`effectiveSchemas`, docs/ios/ARCHITECTURE.md §4.1, I-004); the rest are app-only and mirror
 * the contracts.ts types they stand for. Query schemas pair with a `QuerySpec` (query.ts).
 */
import { z } from 'zod';
import { ISO_DATE_FORMAT } from '@nett/core/ledger/dates.ts';
import { TXN_KINDS } from '@nett/core/types.ts';
import { effectiveSchemas } from '@nett/mcp/tools.ts';
import { uuid } from '@nett/mcp/uuid.ts';
import { updateAccountSchema } from '@nett/server/planning/validate.ts';
import { QUERY_LIMITS } from './limits.ts';
import type { QuerySpec } from './query.ts';

const minor = z.number().int().refine(Number.isSafeInteger, 'safe integer');
const weight = z.number().int().min(1);
const evidenceDigest = z.string().regex(/^[0-9a-f]{64}$/u);
export const recurringDecisionBody = z.strictObject({
  seriesId: evidenceDigest,
  evidenceVersion: evidenceDigest,
  decision: z.enum(['confirmed', 'dismissed']),
});
const shares = z
  .array(z.strictObject({ personId: uuid, weight }))
  .min(1)
  .max(12);

/** RuleAction (core/types.ts): what an edit files a transaction as. */
export const ruleAction = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('categorize'), categoryId: uuid }),
  z.strictObject({ type: z.literal('person'), personId: uuid }),
  z.strictObject({
    type: z.literal('split'),
    categoryId: uuid,
    myWeight: z.number().int().min(0),
    shares,
  }),
  z.strictObject({ type: z.literal('transfer'), toAccountId: uuid }),
  z.strictObject({ type: z.literal('income'), incomeAccountId: uuid }),
  z.strictObject({ type: z.literal('tag'), projectId: uuid }),
]);

// ------------------------------------------------------------------------------------------
// Queries
// ------------------------------------------------------------------------------------------

export const HOME_QUERY: QuerySpec = { queueLimit: 'int' };
export const homeQuery = z.object({
  queueLimit: z.number().int().min(1).max(QUERY_LIMITS.homeQueueMax).default(QUERY_LIMITS.homeQueueDefault),
});

export const QUESTIONS_QUERY: QuerySpec = { limit: 'int' };
export const questionsQuery = z.object({
  limit: z.number().int().min(1).max(QUERY_LIMITS.questionsMax).default(QUERY_LIMITS.questionsDefault),
});

/** TransactionFilter: MCP list_transactions plus the two filters the timeline has and MCP does not. */
export const TRANSACTIONS_QUERY: QuerySpec = {
  accountId: 'string',
  categoryId: 'string',
  personId: 'string',
  projectId: 'string',
  state: 'list',
  kind: 'list',
  from: 'string',
  to: 'string',
  search: 'string',
  minAbsMinor: 'int',
  limit: 'int',
  cursor: 'string',
};
export const transactionsQuery = effectiveSchemas.list_transactions.extend({
  kind: z.array(z.enum(TXN_KINDS)).max(TXN_KINDS.length).optional(),
  minAbsMinor: minor.refine((n) => n >= 0, 'non-negative').optional(),
});

/** GET /v1/imports: MCP get_import_status without importId (that is GET /v1/imports/:id). */
export const IMPORTS_QUERY: QuerySpec = { limit: 'int' };
export const importsQuery = z.object({
  limit: z.number().int().min(1).max(QUERY_LIMITS.importsMax).default(QUERY_LIMITS.importsDefault),
});

/** GET /v1/audit: newest first; `before` is the id of the last entry of the previous page. */
export const AUDIT_QUERY: QuerySpec = { limit: 'int', before: 'int' };
export const auditQuery = z.object({
  limit: z.number().int().min(1).max(QUERY_LIMITS.auditMax).default(QUERY_LIMITS.auditDefault),
  before: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
});

/** SpendingQuery = MCP get_spending. */
export const SPENDING_QUERY: QuerySpec = {
  from: 'string',
  to: 'string',
  groupBy: 'string',
  includeProjects: 'bool',
};
export const spendingQuery = effectiveSchemas.get_spending;

// ------------------------------------------------------------------------------------------
// Bodies
// ------------------------------------------------------------------------------------------

/**
 * The setup flags, as the web's onboarding writes them (updateProfileAction): each step left with
 * Continue, and setup dismissed. `continued` is derived by the server and never written, so it is
 * an unknown key here.
 */
const onboardingPatch = z.strictObject({
  accountsDone: z.boolean().optional(),
  shortcutDone: z.boolean().optional(),
  firstImportDone: z.boolean().optional(),
  agentDone: z.boolean().optional(),
  dismissed: z.boolean().optional(),
});

/** A settings key, or an onboarding with at least one flag. */
function changesSomething(patch: { onboarding?: object | undefined }): boolean {
  const { onboarding, ...settings } = patch;
  return Object.keys(settings).length > 0 || Object.keys(onboarding ?? {}).length > 0;
}

/**
 * The first day Nett counts, as the web's actions take it: the shape only (@nett/core). The
 * use-cases refuse a day that is not real or is after today in the owner's zone (requireTrackFrom).
 */
const trackFrom = z.string().regex(ISO_DATE_FORMAT);

/**
 * PATCH /v1/me: the settings and setup flags the app edits, with the web's limits
 * (updateProfileAction); access.updateProfile validates them again.
 */
const profilePatchBody = z.strictObject({
  displayName: z.string().trim().max(80).nullable().optional(),
  pushThresholdMajor: z.number().int().min(0).max(100_000_000).optional(),
  digestHour: z.number().int().min(0).max(23).optional(),
  cashCheckWeekday: z.number().int().min(0).max(6).optional(),
  trackFrom: trackFrom.optional(),
  onboarding: onboardingPatch.optional(),
});

export const profilePatch = profilePatchBody.refine(changesSomething, 'nothing to change');

/** Strict opt-in extension. The original profile route still rejects these keys. */
export const profileWithAiPatch = profilePatchBody
  .extend({
    aiEnabled: z.boolean().optional(),
    aiConsent: z.strictObject({ version: z.string().min(1).max(64) }).optional(),
  })
  .refine(changesSomething, 'nothing to change');

/**
 * POST /v1/workspace/reset: the first day Nett counts afterwards, and what the person typed
 * (checked against the phrase by the route, with the web's rule: workspace.ts).
 */
export const resetBody = z.strictObject({
  trackFrom,
  confirmation: z.string().max(100),
});

/**
 * POST /v1/account/delete: what the person typed. The deletion checks it against the phrase itself
 * (accountDeletion.deleteAccount, the web's rule), so the screen is never the only guard.
 */
export const deleteAccountBody = z.strictObject({
  confirmation: z.string().max(100),
});

/** CreateAccountInput, validated with the schema accounts.createAccount uses. */
export { createAccountSchema as createAccountBody } from '@nett/server/planning/validate.ts';

/** PATCH /v1/accounts/:id: accounts.updateAccount's own schema, with something to change. */
export const updateAccountBody = updateAccountSchema.refine(
  (v) => Object.keys(v).length > 0,
  'nothing to change',
);

/** POST /v1/accounts/:id/aliases: one routing alias (accounts.addAlias normalises it). */
export { aliasSchema as aliasBody } from '@nett/server/planning/validate.ts';

export const addTransactionBody = effectiveSchemas.add_transaction;

/** EditTransactionInput without transactionId (it is the path). */
export const editTransactionBody = z
  .strictObject({
    classify: ruleAction.optional(),
    projectId: uuid.nullable().optional(),
    description: z.string().min(1).max(200).optional(),
    note: z.string().max(500).nullable().optional(),
    saveAsRule: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.classify !== undefined ||
      v.projectId !== undefined ||
      v.description !== undefined ||
      v.note !== undefined,
    'nothing to change',
  )
  .refine((v) => v.saveAsRule !== true || v.classify !== undefined, 'saveAsRule needs classify');

/** QuestionAnswer + the path's question id: MCP resolve_question. */
export const answerQuestionInput = effectiveSchemas.resolve_question;

/**
 * AnswerGroupInput (contracts-groups.ts): `{ groupKey, answer: { optionId } | { custom }, questionId? }`.
 * Flattened onto MCP resolve_group, which validates the answer itself (rulable answers only).
 */
export const answerGroupBody = z.strictObject({
  groupKey: z.string().min(1).max(300),
  questionId: uuid.optional(),
  answer: z.union([
    z.strictObject({ optionId: z.string().min(1).max(20), saveAsRule: z.boolean().optional() }),
    z.strictObject({ custom: z.unknown(), saveAsRule: z.boolean().optional() }),
  ]),
});

export const importBody = effectiveSchemas.import_statement;

/** Opts `POST /v1/imports` into PDFs, learning and locked PDFs (statement-files.ts). */
export const STATEMENT_FILES_CAPABILITY = 'statement-files-v1';

/** A locked PDF's password: used for one read, kept nowhere (docs/learned-formats.md §7.3). */
export const MAX_PDF_PASSWORD_CHARS = 128;

/** The import body with the capability: a password for a locked PDF, and a request to learn. */
export const statementUploadBody = importBody
  .extend({
    password: z.string().min(1).max(MAX_PDF_PASSWORD_CHARS).optional(),
    learn: z
      .strictObject({
        relearn: z.boolean().optional(),
        dateOrder: z.enum(['day_first', 'month_first']).optional(),
        cardOwed: z.boolean().optional(),
      })
      .optional(),
  })
  .refine((body) => body.learn === undefined || body.accountId !== undefined, {
    message: 'Choose the account this statement is for.',
    path: ['accountId'],
  });

/** Receipt photos from the app: JPEG, PNG or HEIC (the app re-encodes to JPEG <= 2 MB). */
export const RECEIPT_MIME_TYPES = ['image/jpeg', 'image/png', 'image/heic'] as const;
export const receiptBody = effectiveSchemas.attach_receipt
  .omit({ imageBase64: true, mimeType: true })
  .extend({
    contentBase64: z.string().min(1).max(7_000_000),
    mimeType: z.enum(RECEIPT_MIME_TYPES),
  });

export const cashCountBody = effectiveSchemas.record_cash_count;
export const settleBody = effectiveSchemas.settle_person;
export const setPlanBody = effectiveSchemas.set_plan;

/** GET /v1/transactions/:id/refile-preview: the category it would be filed under. */
export const REFILE_PREVIEW_QUERY: QuerySpec = { categoryId: 'string' };
export const refilePreviewQuery = z.object({ categoryId: uuid });

/** POST /v1/transactions/:id/refile: the category to file it under (a rule is saved with it). */
export const refileBody = z.strictObject({ categoryId: uuid });

/** POST /v1/transactions/:id/void: why (entries.voidTransaction trims it to 200). */
export const voidBody = z.strictObject({ reason: z.string().trim().min(1).max(200) });

/**
 * POST /v1/agent-tokens: as the web's createAgentTokenAction (name 1-60 after trimming, scope),
 * plus the expiry access.createAgentToken takes (1-365 days; null or absent = never).
 */
export const agentTokenBody = z.strictObject({
  name: z.string().trim().min(1).max(60),
  scope: z.enum(['read', 'read_write']),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
});

/**
 * A bank's SMS sender as the person typed it ("077 123 4567", "SampleBnk"). Only bounded here:
 * formats.bindSmsSender and unbindSmsSender normalise it and refuse what is no sender, in words.
 */
const smsSender = z.string().max(QUERY_LIMITS.smsSenderMaxChars);

/** POST /v1/sms-senders: the sender, and the bank account or card its texts are for (D-132). */
export const smsSenderBody = z.strictObject({ sender: smsSender, accountId: uuid });

/** DELETE /v1/sms-senders/:sender: the path's sender, percent-decoded by the router. */
export const smsSenderPath = z.strictObject({ sender: smsSender });

/** POST /v1/devices: the phone's marketing name, e.g. "iPhone 14 Pro". */
export const deviceBody = z.strictObject({ name: z.string().trim().min(1).max(60) });

/** PushTokenInput (§4.3): an APNs device token in hex. */
export const PUSH_TOKEN = /^[0-9a-f]{64,200}$/iu;
export const pushTokenBody = z.strictObject({
  token: z.string().regex(PUSH_TOKEN, 'an APNs device token in hex, 64 to 200 characters'),
  environment: z.enum(['development', 'production']),
  deviceId: uuid.optional(),
});
export type PushTokenInput = z.infer<typeof pushTokenBody>;
