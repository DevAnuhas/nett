/**
 * Every endpoint of the app API, exactly docs/ios/ARCHITECTURE.md §4.2. Where an endpoint equals
 * an MCP tool, it validates with that tool's schema and runs `TOOLS[name].run` (I-004); the
 * differences are said per endpoint (`source: 'manual'`, files `via: 'web'`, unwrapped results).
 */
import {
  TOOLS,
  defaultUseCases as toolUseCases,
  effectiveSchemas,
  guessStatementMime,
} from '@nett/mcp/tools.ts';
import {
  access,
  accounts,
  capture,
  entries,
  formats,
  imports,
  merchantLogos,
  planning,
  recurring,
  review,
  transactions,
} from '@nett/server';
import { AppApiError, parseWith } from './errors.ts';
import { registerPushToken, unregisterPushToken } from './push-tokens.ts';
import { queryObject } from './query.ts';
import { previewRefile, refile } from './refile.ts';
import { noInput, read, write } from './routes.ts';
import type { AuditTarget, Call, Route } from './routes.ts';
import {
  AUDIT_QUERY,
  HOME_QUERY,
  IMPORTS_QUERY,
  QUESTIONS_QUERY,
  REFILE_PREVIEW_QUERY,
  SPENDING_QUERY,
  TRANSACTIONS_QUERY,
  addTransactionBody,
  agentTokenBody,
  aliasBody,
  auditQuery,
  answerGroupBody,
  answerQuestionInput,
  cashCountBody,
  createAccountBody,
  deviceBody,
  editTransactionBody,
  homeQuery,
  importBody,
  importsQuery,
  profilePatch,
  profileWithAiPatch,
  pushTokenBody,
  questionsQuery,
  recurringDecisionBody,
  receiptBody,
  refileBody,
  refilePreviewQuery,
  setPlanBody,
  settleBody,
  smsSenderBody,
  smsSenderPath,
  spendingQuery,
  transactionsQuery,
  updateAccountBody,
  voidBody,
} from './schemas.ts';
import { fileBytes } from './uploads.ts';
import {
  accountDetail,
  accountsView,
  homeView,
  institutionViews,
  openQuestion,
  queueWithoutAi,
  planScreen,
  profileWithoutAi,
} from './views.ts';
// oxlint-disable-next-line import/max-dependencies -- the route table takes each endpoint module once
import { WORKSPACE_ROUTES } from './workspace.ts';
// oxlint-disable-next-line import/max-dependencies -- the route table takes each endpoint module once
import { ACCOUNT_ROUTES } from './account.ts';
import { AI_ROUTES } from './ai.ts';
import { DEMO_ROUTES } from './demo.ts';
import { STATEMENT_FILE_ROUTES } from './statement-files.ts';

/** The `:id` (or `:token`, `:sender`) path parameter; the router guarantees it exists. */
function param(call: Call, name: 'id' | 'token' | 'sender'): string {
  const value = call.params[name];
  if (value === undefined) throw new AppApiError('not_found', 'Not found.');
  return value;
}

/** The JSON body as an object (the handler refuses anything else before a route sees it). */
function bodyObject(call: Call): Record<string, unknown> {
  const { body } = call;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AppApiError('invalid_input', 'The body must be a JSON object.');
  }
  return { ...body };
}

function target(type: string, id: string | null | undefined): AuditTarget | undefined {
  return id === null || id === undefined ? undefined : { type, id };
}

/** An id in an MCP tool's output: `output[key]` itself, or its `id` (e.g. `rule.id`). */
function idIn(output: Record<string, unknown>, key: string): string | undefined {
  const value: unknown = output[key];
  if (typeof value === 'string') return value;
  const nested: unknown = typeof value === 'object' && value !== null ? Reflect.get(value, 'id') : undefined;
  return typeof nested === 'string' ? nested : undefined;
}

/** The length of an array in an MCP tool's output (0 when it is not an array). */
function countIn(output: Record<string, unknown>, key: string): number {
  const value: unknown = output[key];
  return Array.isArray(value) ? value.length : 0;
}

/** A versioned extension must be requested explicitly by the client. */
function wantsAiSettings({ query }: Call): boolean {
  const values = query.getAll('capability');
  return values.length === 1 && values[0] === 'ai-settings-v1';
}

const READS: Route[] = [
  read({
    pattern: '/v1/home',
    parse: (call) => parseWith(homeQuery, queryObject(call.query, HOME_QUERY)),
    run: async (ctx, q) => homeView(ctx, q.queueLimit),
  }),
  read({
    pattern: '/v1/me',
    parse: wantsAiSettings,
    run: async (ctx, withAi) => {
      const profile = await access.getProfile(ctx);
      return withAi ? profile : profileWithoutAi(profile);
    },
  }),
  read({
    pattern: '/v1/capture',
    parse: noInput,
    run: capture.bankSmsCapture,
  }),
  read({
    pattern: '/v1/merchant-logos',
    parse: (call) => parseWith(questionsQuery, queryObject(call.query, QUESTIONS_QUERY)),
    run: async (ctx, q) => {
      const queue = await review.getReviewQueue(ctx, { limit: q.limit });
      const keys = queue.groups.flatMap((group) => group.sample[0]?.merchant ?? []);
      return { logos: await merchantLogos.publishedMerchantLogos(ctx, keys) };
    },
  }),
  read({
    pattern: '/v1/recurring',
    parse: noInput,
    run: recurring.listRecurringCharges,
  }),
  read({
    pattern: '/v1/accounts',
    parse: noInput,
    // = MCP get_balances, plus systemRole on categories, income sources and people.
    run: async (ctx) => accountsView(ctx),
  }),
  read({
    pattern: '/v1/accounts/:id',
    parse: (call) => param(call, 'id'),
    run: async (ctx, id) => accountDetail(ctx, id),
  }),
  read({
    pattern: '/v1/institutions',
    parse: noInput,
    run: async () => ({ institutions: institutionViews() }),
  }),
  read({
    pattern: '/v1/transactions',
    parse: (call) => parseWith(transactionsQuery, queryObject(call.query, TRANSACTIONS_QUERY)),
    run: async (ctx, filter) => transactions.listTransactions(ctx, filter),
  }),
  read({
    pattern: '/v1/transactions/:id',
    parse: (call) => param(call, 'id'),
    run: async (ctx, id) => transactions.getTransaction(ctx, id),
  }),
  read({
    pattern: '/v1/transactions/:id/refile-preview',
    // Switched off for the first release: see AppApiOptions.features.
    feature: 'refile',
    parse: (call) => ({
      ...parseWith(refilePreviewQuery, queryObject(call.query, REFILE_PREVIEW_QUERY)),
      transactionId: param(call, 'id'),
    }),
    // What POST /v1/transactions/:id/refile would do (the rule and what else it files); app only.
    run: async (ctx, input) => previewRefile(ctx, input),
  }),
  read({
    pattern: '/v1/questions',
    parse: (call) => parseWith(questionsQuery, queryObject(call.query, QUESTIONS_QUERY)),
    run: async (ctx, q) => queueWithoutAi(await review.getReviewQueue(ctx, { limit: q.limit })),
  }),
  read({
    pattern: '/v1/questions/:id',
    parse: (call) => param(call, 'id'),
    run: async (ctx, id) => openQuestion(ctx, id),
  }),
  read({
    pattern: '/v1/rules',
    parse: noInput,
    run: async (ctx) => ({ rules: await review.listRules(ctx) }),
  }),
  read({
    pattern: '/v1/imports',
    parse: (call) => parseWith(importsQuery, queryObject(call.query, IMPORTS_QUERY)),
    // = MCP get_import_status without importId.
    run: async (ctx, q) => TOOLS.get_import_status.run(ctx, { limit: q.limit }, toolUseCases),
  }),
  read({
    pattern: '/v1/imports/:id',
    parse: (call) => param(call, 'id'),
    run: async (ctx, id) => imports.getImport(ctx, id),
  }),
  read({
    pattern: '/v1/people',
    parse: noInput,
    run: async (ctx) => TOOLS.get_people_balances.run(ctx, {}, toolUseCases),
  }),
  read({ pattern: '/v1/plan', parse: noInput, run: async (ctx) => planScreen(ctx) }),
  read({
    pattern: '/v1/spending',
    parse: (call) => parseWith(spendingQuery, queryObject(call.query, SPENDING_QUERY)),
    run: async (ctx, q) => TOOLS.get_spending.run(ctx, q, toolUseCases),
  }),
  read({
    pattern: '/v1/devices',
    parse: noInput,
    run: async (ctx) => ({ devices: await access.listDevices(ctx) }),
  }),
  read({
    pattern: '/v1/agents',
    parse: noInput,
    run: async (ctx) => ({
      tokens: await access.listAgentTokens(ctx),
      grants: await access.listOAuthGrants(ctx),
    }),
  }),
  read({
    pattern: '/v1/audit',
    parse: (call) => parseWith(auditQuery, queryObject(call.query, AUDIT_QUERY)),
    run: async (ctx, q) => ({ entries: await access.listAudit(ctx, q) }),
  }),
];

/** AnswerGroupInput flattened onto MCP resolve_group (which validates the answer). */
function groupAnswer(call: Call) {
  const body = parseWith(answerGroupBody, bodyObject(call));
  if (body.answer.saveAsRule === false) {
    throw new AppApiError('invalid_input', 'A group answer always saves a rule: leave saveAsRule out.');
  }
  const answer =
    'optionId' in body.answer ? { optionId: body.answer.optionId } : { custom: body.answer.custom };
  return parseWith(effectiveSchemas.resolve_group, {
    groupKey: body.groupKey,
    ...(body.questionId === undefined ? {} : { questionId: body.questionId }),
    ...answer,
  });
}

const QUESTION_WRITES: Route[] = [
  write({
    method: 'POST',
    pattern: '/v1/recurring/decision',
    name: 'recurring_decision',
    noContent: true,
    parse: (call) => parseWith(recurringDecisionBody, bodyObject(call)),
    run: recurring.decideRecurringCharge,
  }),
  write({
    method: 'POST',
    pattern: '/v1/questions/:id/answer',
    name: 'resolve_question',
    parse: (call) => parseWith(answerQuestionInput, { ...bodyObject(call), questionId: param(call, 'id') }),
    run: async (ctx, input) => TOOLS.resolve_question.run(ctx, input, toolUseCases),
    target: (out) => target('question', idIn(out, 'questionId')),
    detail: (out) => ({ autoResolved: countIn(out, 'autoResolvedQuestionIds') }),
  }),
  write({
    method: 'POST',
    pattern: '/v1/questions/:id/dismiss',
    body: 'none',
    name: 'dismiss_question',
    noContent: true,
    parse: (call) => param(call, 'id'),
    run: async (ctx, id) => {
      await review.dismissQuestion(ctx, id);
      return id;
    },
    target: (id) => target('question', id),
  }),
  write({
    method: 'POST',
    pattern: '/v1/question-groups/answer',
    name: 'resolve_group',
    parse: groupAnswer,
    run: async (ctx, input) => TOOLS.resolve_group.run(ctx, input, toolUseCases),
    target: (out) => target('rule', idIn(out, 'rule')),
    detail: (out) => ({ count: countIn(out, 'resolvedQuestionIds') }),
  }),
  write({
    method: 'POST',
    pattern: '/v1/rules/:id/undo',
    body: 'none',
    name: 'undo_rule',
    parse: (call) => ({ ruleId: param(call, 'id') }),
    run: async (ctx, input) => TOOLS.undo_rule.run(ctx, input, toolUseCases),
    target: (out) => target('rule', idIn(out, 'ruleId')),
    detail: (out) => ({ reverted: countIn(out, 'revertedTransactionIds') }),
  }),
];

const LEDGER_WRITES: Route[] = [
  write({
    method: 'POST',
    pattern: '/v1/accounts',
    name: 'create_account',
    parse: (call) => parseWith(createAccountBody, bodyObject(call)),
    run: async (ctx, input) => accounts.createAccount(ctx, input),
    target: (out) => target('account', out.id),
  }),
  write({
    method: 'PATCH',
    pattern: '/v1/accounts/:id',
    name: 'update_account',
    parse: (call) => ({ id: param(call, 'id'), patch: parseWith(updateAccountBody, bodyObject(call)) }),
    run: async (ctx, input) => accounts.updateAccount(ctx, input.id, input.patch),
    target: (out) => target('account', out.id),
  }),
  write({
    method: 'POST',
    pattern: '/v1/accounts/:id/archive',
    body: 'none',
    name: 'archive_account',
    noContent: true,
    parse: (call) => param(call, 'id'),
    run: async (ctx, id) => {
      await accounts.archiveAccount(ctx, id);
      return id;
    },
    target: (id) => target('account', id),
  }),
  write({
    method: 'POST',
    pattern: '/v1/accounts/:id/aliases',
    name: 'add_alias',
    noContent: true,
    parse: (call) => ({ id: param(call, 'id'), alias: parseWith(aliasBody, bodyObject(call)) }),
    run: async (ctx, input) => {
      await accounts.addAlias(ctx, input.id, input.alias);
      return input.id;
    },
    target: (id) => target('account', id),
  }),
  write({
    method: 'POST',
    pattern: '/v1/transactions',
    name: 'add_transaction',
    parse: (call) => parseWith(addTransactionBody, bodyObject(call)),
    // Typed in the app by the owner: source manual (MCP records 'agent').
    run: async (ctx, input) => entries.addTransaction(ctx, { ...input, source: 'manual' }),
    target: (out) => target('transaction', out.id),
  }),
  write({
    method: 'PATCH',
    pattern: '/v1/transactions/:id',
    name: 'edit_transaction',
    parse: (call) => ({
      ...parseWith(editTransactionBody, bodyObject(call)),
      transactionId: param(call, 'id'),
    }),
    run: async (ctx, input) => entries.editTransaction(ctx, input),
    target: (out) => target('transaction', out.id),
  }),
  write({
    method: 'POST',
    pattern: '/v1/transactions/:id/refile',
    name: 'refile_transaction',
    feature: 'refile',
    parse: (call) => ({ ...parseWith(refileBody, bodyObject(call)), transactionId: param(call, 'id') }),
    // Change category: files it and saves the rule an answer would (app only; refile.ts).
    run: async (ctx, input) => refile(ctx, input),
    target: (out) => target('transaction', out.transaction.id),
    detail: (out) => ({
      filed: out.alsoFiledTransactionIds.length,
      rule: out.rule === null ? 'none' : 'saved',
    }),
  }),
  write({
    method: 'POST',
    pattern: '/v1/transactions/:id/void',
    name: 'void_transaction',
    noContent: true,
    parse: (call) => ({ id: param(call, 'id'), reason: parseWith(voidBody, bodyObject(call)).reason }),
    run: async (ctx, input) => {
      await entries.voidTransaction(ctx, input.id, input.reason);
      return input.id;
    },
    target: (id) => target('transaction', id),
  }),
  write({
    method: 'POST',
    pattern: '/v1/imports',
    body: 'file',
    name: 'import_statement',
    parse: (call) => {
      const input = parseWith(importBody, bodyObject(call));
      return {
        fileName: input.fileName,
        bytes: fileBytes(input.contentBase64),
        mimeType: input.mimeType ?? guessStatementMime(input.fileName),
        accountId: input.accountId,
      };
    },
    run: async (ctx, input) => imports.importStatement(ctx, { ...input, via: 'web' }),
    target: (out) => target('statement_import', out.importId),
  }),
  write({
    method: 'POST',
    pattern: '/v1/receipts',
    body: 'file',
    name: 'attach_receipt',
    parse: (call) => {
      const input = parseWith(receiptBody, bodyObject(call));
      return {
        bytes: fileBytes(input.contentBase64),
        mimeType: input.mimeType,
        fileName: input.fileName,
        extracted: input.extracted,
        transactionId: input.transactionId,
        accountId: input.accountId,
        confirmNotDuplicate: input.confirmNotDuplicate,
      };
    },
    run: async (ctx, input) => entries.attachReceipt(ctx, { ...input, via: 'web' }),
    target: (out) => target('transaction', out.transactionId),
  }),
  write({
    method: 'POST',
    pattern: '/v1/cash-counts',
    name: 'record_cash_count',
    parse: (call) => parseWith(cashCountBody, bodyObject(call)),
    run: async (ctx, input) => entries.recordCashCount(ctx, input),
    target: (out) => target('cash_count', out.countId),
  }),
  write({
    method: 'POST',
    pattern: '/v1/people/settle',
    name: 'settle_person',
    parse: (call) => parseWith(settleBody, bodyObject(call)),
    // MCP wraps it as { transaction }; the app gets the TransactionDetail itself.
    run: async (ctx, input) => entries.settlePerson(ctx, input),
    target: (out) => target('transaction', out.id),
  }),
  write({
    method: 'POST',
    pattern: '/v1/plan',
    name: 'set_plan',
    parse: (call) => parseWith(setPlanBody, bodyObject(call)),
    // MCP wraps it as { plan }; the app gets the PlanView itself.
    run: async (ctx, input) => planning.setPlan(ctx, input),
  }),
];

const ACCESS_WRITES: Route[] = [
  write({
    method: 'PATCH',
    pattern: '/v1/me',
    name: 'update_profile',
    parse: (call) => {
      const withAi = wantsAiSettings(call);
      const body = bodyObject(call);
      const patch = withAi ? parseWith(profileWithAiPatch, body) : parseWith(profilePatch, body);
      return { withAi, patch };
    },
    run: async (ctx, { withAi, patch }) => {
      const profile = await access.updateProfile(ctx, patch);
      return withAi ? profile : profileWithoutAi(profile);
    },
  }),
  write({
    method: 'POST',
    pattern: '/v1/devices',
    name: 'create_device',
    parse: (call) => parseWith(deviceBody, bodyObject(call)),
    run: async (ctx, input) => access.createDevice(ctx, input.name),
    target: (out) => target('device', out.item.id),
  }),
  write({
    method: 'DELETE',
    pattern: '/v1/devices/:id',
    body: 'none',
    name: 'revoke_device',
    noContent: true,
    parse: (call) => param(call, 'id'),
    run: async (ctx, id) => {
      await access.revokeDevice(ctx, id);
      return id;
    },
    target: (id) => target('device', id),
  }),
  write({
    method: 'POST',
    pattern: '/v1/agent-tokens',
    name: 'create_agent_token',
    parse: (call) => parseWith(agentTokenBody, bodyObject(call)),
    run: async (ctx, input) => access.createAgentToken(ctx, input),
    target: (out) => target('agent_token', out.item.id),
    // As the web: the scope is a setting, not personal data.
    detail: (out) => ({ scope: out.item.scope }),
  }),
  write({
    method: 'DELETE',
    pattern: '/v1/agent-tokens/:id',
    body: 'none',
    name: 'revoke_agent_token',
    noContent: true,
    parse: (call) => param(call, 'id'),
    run: async (ctx, id) => {
      await access.revokeAgentToken(ctx, id);
      return id;
    },
    target: (id) => target('agent_token', id),
  }),
  write({
    method: 'DELETE',
    pattern: '/v1/oauth-grants/:id',
    body: 'none',
    name: 'revoke_grant',
    noContent: true,
    parse: (call) => param(call, 'id'),
    run: async (ctx, id) => {
      await access.revokeOAuthGrant(ctx, id);
      return id;
    },
    target: (id) => target('oauth_grant', id),
  }),
  write({
    method: 'POST',
    pattern: '/v1/push-tokens',
    name: 'register_push',
    noContent: true,
    parse: (call) => parseWith(pushTokenBody, bodyObject(call)),
    run: async (ctx, input) => registerPushToken(ctx, input),
    target: (out) => target('apns_token', out.id),
  }),
  write({
    method: 'DELETE',
    pattern: '/v1/push-tokens/:token',
    body: 'none',
    name: 'unregister_push',
    noContent: true,
    parse: (call) => ({
      token: param(call, 'token'),
      priorOnly: queryObject(call.query, { prior: 'bool' }).prior === true,
    }),
    run: async (ctx, { token, priorOnly }) => unregisterPushToken(ctx, token, priorOnly),
  }),
];

/**
 * A bank's SMS sender the person binds to one of their bank accounts or cards (D-132,
 * formats/senders.ts): only a bound sender's texts are stored and read. Every sender answered is in
 * its one form ("0771234567" is "+94771234567"). An audit row never holds one: it can be a number.
 */
const SMS_SENDER_ROUTES: Route[] = [
  read({
    pattern: '/v1/sms-senders',
    parse: noInput,
    run: async (ctx) => ({ senders: await formats.listSmsSenders(ctx) }),
  }),
  write({
    method: 'POST',
    pattern: '/v1/sms-senders',
    name: 'bind_sms_sender',
    parse: (call) => parseWith(smsSenderBody, bodyObject(call)),
    run: async (ctx, input) => formats.bindSmsSender(ctx, input),
    target: (out) => target('account', out.accountId),
  }),
  write({
    method: 'DELETE',
    // Percent-encoded ("+" as %2B; a raw "+" is kept): the router decodes the segment.
    pattern: '/v1/sms-senders/:sender',
    body: 'none',
    name: 'unbind_sms_sender',
    noContent: true,
    parse: (call) => parseWith(smsSenderPath, { sender: param(call, 'sender') }).sender,
    // Idempotent, as unbindSmsSender is: an unknown sender, or another person's, is a 204 too.
    run: async (ctx, sender) => formats.unbindSmsSender(ctx, sender),
  }),
];

/** Every route, reads first; Start over's read and write live with it (workspace.ts). */
export const ROUTES: readonly Route[] = [
  ...READS,
  ...QUESTION_WRITES,
  ...LEDGER_WRITES,
  ...ACCESS_WRITES,
  ...SMS_SENDER_ROUTES,
  ...WORKSPACE_ROUTES,
  ...ACCOUNT_ROUTES,
  ...DEMO_ROUTES,
  ...STATEMENT_FILE_ROUTES,
  ...AI_ROUTES,
];
