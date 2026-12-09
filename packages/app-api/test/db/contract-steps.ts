/**
 * The contract fixtures as an ordered script (docs/ios/ARCHITECTURE.md §4.4): one step per fixture,
 * run in this order against the rich seed (state carries over: the transaction added is the one
 * edited, the rule saved is the one undone). Requests are written with placeholders:
 *
 *   <account:combank>   a seeded id (seed.ts refs)
 *   <transaction:added> an id captured from an earlier step's response
 *   <unknown>           a fresh random UUID (nothing has it)
 *
 * fixtures/README.md documents the scheme for the Swift side.
 */
import { APP_LIMITS } from '../../src/limits.ts';
import { field } from './kit.ts';
import type { StorageFaults } from '../../../server/test/support/fake-storage.ts';

/**
 * The caller selects the seeded owner or an isolated account for a particular behavior. An
 * outage uses the owner's token with an unavailable JWKS, and AI uses a separate consented
 * ledger with scripted responses or an isolated gate with no model port.
 */
export type Caller = 'owner' | 'none' | 'demo' | 'burst' | 'outage' | 'ended' | 'deleter' | 'ai' | 'ai-off';

export interface Step {
  name: string;
  caller?: Caller;
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT';
  path: string;
  query?: Record<string, string>;
  body?: unknown;
  status: number;
  /** New refs from the response body. */
  capture?: (body: unknown) => Record<string, string>;
  /** The deleter's fake Storage fails these calls (a deletion that stops partway). */
  storageFaults?: StorageFaults;
}

function str(value: unknown, what: string): string {
  if (typeof value !== 'string') throw new TypeError(`capture: ${what} is not a string`);
  return value;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** The id of the last audit entry on a page (what `before` takes for the next one). */
function lastAuditId(body: unknown): string {
  const id = field(list(field(body, 'entries')).at(-1), 'id');
  if (typeof id !== 'number') throw new TypeError('capture: the last audit entry has no id');
  return String(id);
}

function projectNamed(body: unknown, name: string): unknown {
  return list(field(body, 'projects')).find((p) => field(p, 'name') === name);
}

/** The first single question whose prompt names `merchant`. */
function singleAbout(body: unknown, merchant: string): unknown {
  return list(field(body, 'singles')).find((q) => String(field(q, 'prompt')).includes(merchant));
}

function groupLabelled(body: unknown, label: string): unknown {
  return list(field(body, 'groups')).find((g) => field(g, 'label') === label);
}

/** A synthetic APNs device token (hex). */
export const SAMPLE_APNS_TOKEN = '5a'.repeat(32);

/** Twelve bytes that start like a JPEG, base64 (Nett stores receipt bytes as given). */
export const SAMPLE_JPEG_BASE64 = '/9j/4AAQSkZJRgAB';

/** `<oversized>` in a request: one character more than a JSON body may hold (the 413 fixture). */
export const OVERSIZED = 'x'.repeat(APP_LIMITS.maxJsonBodyBytes + 1);

/** A CSV no statement parser reads (two synthetic lines), base64. */
export const UNREADABLE_CSV_BASE64 = btoa('Sample notes,not a statement\nLine two,still not one\n');

/** The filters the first transactions page uses; the next page adds its cursor. */
const CAFE_PAGE = { state: 'confirmed', kind: 'purchase,refund', search: 'sample cafe', limit: '2' };

export function steps(heldStatementBase64: string): Step[] {
  return [
    { name: 'get-home', method: 'GET', path: '/v1/home', status: 200 },
    { name: 'get-merchant-logos', method: 'GET', path: '/v1/merchant-logos', status: 200 },
    { name: 'get-recurring', method: 'GET', path: '/v1/recurring', status: 200 },
    {
      name: 'post-recurring-decision-missing',
      method: 'POST',
      path: '/v1/recurring/decision',
      body: { seriesId: 'a'.repeat(64), evidenceVersion: 'b'.repeat(64), decision: 'confirmed' },
      status: 409,
    },
    {
      // The maximum, which holds the whole queue (17 open): a smaller page cuts between questions
      // that tie in order, so the option actions it records (and so its shape) vary per export.
      name: 'get-home-queue-limit',
      method: 'GET',
      path: '/v1/home',
      query: { queueLimit: '20' },
      status: 200,
    },
    { name: 'get-me', method: 'GET', path: '/v1/me', status: 200 },
    {
      name: 'patch-me',
      method: 'PATCH',
      path: '/v1/me',
      body: { digestHour: 21, pushThresholdMajor: 5000 },
      status: 200,
    },
    {
      name: 'patch-me-onboarding',
      method: 'PATCH',
      path: '/v1/me',
      body: { onboarding: { accountsDone: true, shortcutDone: true, dismissed: false } },
      status: 200,
    },
    { name: 'get-accounts', method: 'GET', path: '/v1/accounts', status: 200 },
    { name: 'get-account', method: 'GET', path: '/v1/accounts/<account:combank>', status: 200 },
    {
      name: 'post-account',
      method: 'POST',
      path: '/v1/accounts',
      body: {
        kind: 'credit_card',
        name: 'Sample card',
        currency: 'LKR',
        bankCode: 'sampath',
        numberMasked: '••4321',
        aliases: [{ kind: 'card_last4', value: '4321' }],
      },
      status: 200,
      capture: (body) => ({ 'account:card': str(field(body, 'id'), 'account id') }),
    },
    {
      name: 'patch-account',
      method: 'PATCH',
      path: '/v1/accounts/<account:card>',
      body: { name: 'Sample travel card', icon: 'airplane' },
      status: 200,
    },
    {
      name: 'post-account-alias',
      method: 'POST',
      path: '/v1/accounts/<account:card>/aliases',
      body: { kind: 'card_last4', value: '8765' },
      status: 204,
    },
    {
      name: 'post-account-archive',
      method: 'POST',
      path: '/v1/accounts/<account:card>/archive',
      status: 204,
    },
    { name: 'get-institutions', method: 'GET', path: '/v1/institutions', status: 200 },
    {
      name: 'get-transactions',
      method: 'GET',
      path: '/v1/transactions',
      query: CAFE_PAGE,
      status: 200,
      capture: (body) => ({
        'transaction:cafe': str(field(body, 'items', 0, 'id'), 'transaction id'),
        'cursor:transactions': str(field(body, 'nextCursor'), 'next cursor'),
      }),
    },
    {
      name: 'get-transactions-next-page',
      method: 'GET',
      path: '/v1/transactions',
      query: { ...CAFE_PAGE, cursor: '<cursor:transactions>' },
      status: 200,
    },
    {
      name: 'get-transactions-by-account',
      method: 'GET',
      path: '/v1/transactions',
      query: {
        accountId: '<account:combank>',
        from: '2026-11-01',
        to: '2026-11-30',
        minAbsMinor: '100000',
        limit: '3',
      },
      status: 200,
    },
    {
      name: 'get-transactions-by-category',
      method: 'GET',
      path: '/v1/transactions',
      query: { categoryId: '<category:transport>', limit: '3' },
      status: 200,
    },
    { name: 'get-transaction', method: 'GET', path: '/v1/transactions/<transaction:cafe>', status: 200 },
    {
      name: 'post-transaction',
      method: 'POST',
      path: '/v1/transactions',
      body: {
        amount: { minor: 85_000, currency: 'LKR' },
        direction: 'out',
        description: 'Sample lunch',
        categoryId: '<category:eating-out>',
      },
      status: 200,
      capture: (body) => ({ 'transaction:added': str(field(body, 'id'), 'transaction id') }),
    },
    {
      name: 'patch-transaction',
      method: 'PATCH',
      path: '/v1/transactions/<transaction:added>',
      body: {
        description: 'Sample dinner',
        classify: { type: 'categorize', categoryId: '<category:groceries>' },
      },
      status: 200,
    },
    {
      name: 'post-transaction-void',
      method: 'POST',
      path: '/v1/transactions/<transaction:added>/void',
      body: { reason: 'Entered twice' },
      status: 204,
    },
    {
      name: 'get-questions',
      method: 'GET',
      path: '/v1/questions',
      query: { limit: '50' },
      status: 200,
      capture: (body) => {
        const single = singleAbout(body, 'SAMPLE FASHION');
        const cafe = groupLabelled(body, 'SAMPLE CAFE');
        return {
          'question:single': str(field(single, 'id'), 'single question'),
          'option:single': str(field(single, 'bestOptionId'), 'single option'),
          'question:dismiss': str(field(singleAbout(body, 'SAMPLEGAMES'), 'id'), 'question to dismiss'),
          'group:cafe': str(field(cafe, 'key'), 'group key'),
          'question:cafe': str(field(cafe, 'representativeQuestionId'), 'representative'),
          'option:cafe': str(field(cafe, 'bestOptionId'), 'group option'),
        };
      },
    },
    { name: 'get-question', method: 'GET', path: '/v1/questions/<question:member>', status: 200 },
    {
      name: 'error-409-ai-off',
      caller: 'ai-off',
      method: 'POST',
      path: '/v1/questions/<ai:question>/explain',
      body: { text: 'Sample Hosting is a shared bill.' },
      status: 409,
    },
    {
      name: 'post-question-explain',
      caller: 'ai',
      method: 'POST',
      path: '/v1/questions/<ai:question>/explain',
      body: { text: 'Two Sample Hosting shares already paid by transfer, another paid in cash.' },
      status: 200,
      capture: (body) => ({ 'ai:proposal': str(field(body, 'proposalId'), 'AI proposal') }),
    },
    {
      name: 'post-proposal-answer',
      caller: 'ai',
      method: 'POST',
      path: '/v1/proposals/<ai:proposal>/answer',
      body: { text: 'The cash share is correct.', version: 1 },
      status: 200,
    },
    {
      name: 'error-409-proposal-answer-version',
      caller: 'ai',
      method: 'POST',
      path: '/v1/proposals/<ai:proposal>/answer',
      body: { text: 'This reply is for the earlier preview.', version: 1 },
      status: 409,
    },
    {
      name: 'error-409-proposal-version',
      caller: 'ai',
      method: 'POST',
      path: '/v1/proposals/<ai:proposal>/confirm',
      body: { version: 1 },
      status: 409,
    },
    {
      name: 'post-proposal-confirm',
      caller: 'ai',
      method: 'POST',
      path: '/v1/proposals/<ai:proposal>/confirm',
      body: { version: 2 },
      status: 200,
    },
    {
      name: 'post-proposal-remember',
      caller: 'ai',
      method: 'POST',
      path: '/v1/proposals/<ai:proposal>/remember',
      status: 200,
      capture: (body) => ({ 'ai:fact': str(field(body, 'id'), 'memory fact') }),
    },
    { name: 'get-memory', caller: 'ai', method: 'GET', path: '/v1/memory', status: 200 },
    {
      name: 'patch-memory-fact',
      caller: 'ai',
      method: 'PATCH',
      path: '/v1/memory/<ai:fact>',
      body: { fact: 'Shared hosting', split: null },
      status: 200,
    },
    {
      name: 'delete-memory-fact',
      caller: 'ai',
      method: 'DELETE',
      path: '/v1/memory/<ai:fact>',
      status: 204,
    },
    {
      name: 'post-proposal-undo',
      caller: 'ai',
      method: 'POST',
      path: '/v1/proposals/<ai:proposal>/undo',
      body: { version: 2 },
      status: 200,
    },
    {
      // A group member answered on its own without a rule: filed under Eating out, its group's
      // representative still waiting. Change category re-files it next.
      name: 'post-question-answer-custom',
      method: 'POST',
      path: '/v1/questions/<question:member>/answer',
      body: { custom: { type: 'categorize', categoryId: '<category:eating-out>' }, saveAsRule: false },
      status: 200,
      capture: (body) => ({ 'transaction:member': str(field(body, 'transactionId'), 'transaction id') }),
    },
    {
      name: 'get-transaction-refile-preview',
      method: 'GET',
      path: '/v1/transactions/<transaction:member>/refile-preview',
      query: { categoryId: '<category:groceries>' },
      status: 200,
    },
    {
      // Saves "Merchant is SAMPLE SUPERMARKET -> Groceries", which files the waiting representative.
      name: 'post-transaction-refile',
      method: 'POST',
      path: '/v1/transactions/<transaction:member>/refile',
      body: { categoryId: '<category:groceries>' },
      status: 200,
      capture: (body) => ({ 'rule:refile': str(field(body, 'rule', 'id'), 'rule id') }),
    },
    {
      name: 'post-question-answer',
      method: 'POST',
      path: '/v1/questions/<question:single>/answer',
      body: { optionId: '<option:single>', saveAsRule: true },
      status: 200,
      capture: (body) => ({ 'rule:answered': str(field(body, 'rule', 'id'), 'rule id') }),
    },
    {
      name: 'post-question-dismiss',
      method: 'POST',
      path: '/v1/questions/<question:dismiss>/dismiss',
      status: 204,
    },
    {
      name: 'post-question-group-answer',
      method: 'POST',
      path: '/v1/question-groups/answer',
      body: {
        groupKey: '<group:cafe>',
        questionId: '<question:cafe>',
        answer: { optionId: '<option:cafe>' },
      },
      status: 200,
      capture: (body) => ({ 'rule:group': str(field(body, 'rule', 'id'), 'rule id') }),
    },
    { name: 'get-rules', method: 'GET', path: '/v1/rules', status: 200 },
    { name: 'post-rule-undo', method: 'POST', path: '/v1/rules/<rule:group>/undo', status: 200 },
    {
      name: 'get-imports',
      method: 'GET',
      path: '/v1/imports',
      query: { limit: '20' },
      status: 200,
      capture: (body) => ({ 'import:reconciled': str(field(body, 'imports', 0, 'importId'), 'import id') }),
    },
    { name: 'get-import', method: 'GET', path: '/v1/imports/<import:reconciled>', status: 200 },
    {
      name: 'post-import',
      method: 'POST',
      path: '/v1/imports',
      body: { fileName: 'combank-nov.csv', mimeType: 'text/csv', contentBase64: heldStatementBase64 },
      status: 200,
    },
    {
      name: 'post-import-unreadable',
      method: 'POST',
      path: '/v1/imports',
      body: { fileName: 'sample-notes.csv', mimeType: 'text/csv', contentBase64: UNREADABLE_CSV_BASE64 },
      status: 200,
    },
    {
      name: 'post-receipt',
      method: 'POST',
      path: '/v1/receipts',
      body: {
        fileName: 'receipt.jpg',
        mimeType: 'image/jpeg',
        contentBase64: SAMPLE_JPEG_BASE64,
        extracted: {
          merchant: 'SAMPLE BAKERY',
          date: '2026-11-30',
          total: { minor: 64_000, currency: 'LKR' },
        },
      },
      status: 200,
    },
    {
      name: 'post-cash-count',
      method: 'POST',
      path: '/v1/cash-counts',
      body: { countedMinor: 300_000 },
      status: 200,
    },
    { name: 'get-people', method: 'GET', path: '/v1/people', status: 200 },
    {
      name: 'post-people-settle',
      method: 'POST',
      path: '/v1/people/settle',
      body: {
        personId: '<person:ama>',
        amount: { minor: 200_000, currency: 'LKR' },
        direction: 'they_paid_me',
        accountId: '<account:cash>',
        date: '2026-11-30',
      },
      status: 200,
    },
    {
      name: 'get-transactions-by-person',
      method: 'GET',
      path: '/v1/transactions',
      query: { personId: '<person:ama>', limit: '3' },
      status: 200,
    },
    { name: 'get-plan', method: 'GET', path: '/v1/plan', status: 200 },
    {
      name: 'post-plan',
      method: 'POST',
      path: '/v1/plan',
      body: { section: 'cap', categoryId: '<category:eating-out>', capMinor: 2_500_000 },
      status: 200,
    },
    {
      name: 'post-plan-project',
      method: 'POST',
      path: '/v1/plan',
      body: { section: 'project', project: { name: 'Sample trip', budgetMinor: 5_000_000 } },
      status: 200,
      capture: (body) => ({
        'project:trip': str(field(projectNamed(body, 'Sample trip'), 'id'), 'project id'),
      }),
    },
    {
      name: 'patch-transaction-project',
      method: 'PATCH',
      path: '/v1/transactions/<transaction:cafe>',
      body: { projectId: '<project:trip>' },
      status: 200,
    },
    {
      name: 'get-transactions-by-project',
      method: 'GET',
      path: '/v1/transactions',
      query: { projectId: '<project:trip>' },
      status: 200,
    },
    {
      name: 'get-spending',
      method: 'GET',
      path: '/v1/spending',
      query: { from: '2026-11-01', to: '2026-11-30', groupBy: 'category' },
      status: 200,
    },
    {
      name: 'get-spending-projects',
      method: 'GET',
      path: '/v1/spending',
      query: { from: '2026-11-01', to: '2026-11-30', groupBy: 'project', includeProjects: 'true' },
      status: 200,
    },
    { name: 'get-devices', method: 'GET', path: '/v1/devices', status: 200 },
    {
      name: 'post-device',
      method: 'POST',
      path: '/v1/devices',
      body: { name: 'iPhone 14 Pro' },
      status: 200,
      capture: (body) => ({ 'device:created': str(field(body, 'item', 'id'), 'device id') }),
    },
    { name: 'get-capture', method: 'GET', path: '/v1/capture', status: 200 },
    { name: 'delete-device', method: 'DELETE', path: '/v1/devices/<device:created>', status: 204 },
    {
      name: 'post-push-token',
      method: 'POST',
      path: '/v1/push-tokens',
      body: { token: SAMPLE_APNS_TOKEN, environment: 'development', deviceId: '<device:seed>' },
      status: 204,
    },
    {
      name: 'delete-push-token',
      method: 'DELETE',
      path: `/v1/push-tokens/${SAMPLE_APNS_TOKEN}`,
      status: 204,
    },
    { name: 'get-agents', method: 'GET', path: '/v1/agents', status: 200 },
    {
      name: 'post-agent-token',
      method: 'POST',
      path: '/v1/agent-tokens',
      body: { name: 'Sample agent', scope: 'read', expiresInDays: 30 },
      status: 200,
      capture: (body) => ({ 'agent-token:created': str(field(body, 'item', 'id'), 'agent token id') }),
    },
    {
      name: 'delete-agent-token',
      method: 'DELETE',
      path: '/v1/agent-tokens/<agent-token:created>',
      status: 204,
    },
    { name: 'delete-oauth-grant', method: 'DELETE', path: '/v1/oauth-grants/<grant:seed>', status: 204 },
    {
      name: 'get-audit',
      method: 'GET',
      path: '/v1/audit',
      query: { limit: '5' },
      status: 200,
      capture: (body) => ({ 'audit:last': lastAuditId(body) }),
    },
    {
      name: 'get-audit-before',
      method: 'GET',
      path: '/v1/audit',
      query: { limit: '5', before: '<audit:last>' },
      status: 200,
    },
    // Errors: one per status the app maps (APIError).
    { name: 'error-401-unauthorized', caller: 'none', method: 'GET', path: '/v1/home', status: 401 },
    // A validly signed token whose session was signed out everywhere (D-090).
    { name: 'error-401-session-ended', caller: 'ended', method: 'GET', path: '/v1/home', status: 401 },
    { name: 'error-404-not-found', method: 'GET', path: '/v1/transactions/<unknown>', status: 404 },
    {
      name: 'error-400-invalid-input',
      method: 'POST',
      path: '/v1/transactions',
      body: { amount: { minor: 0, currency: 'LKR' }, direction: 'out', description: '' },
      status: 400,
    },
    {
      name: 'error-409-conflict',
      method: 'POST',
      path: '/v1/accounts',
      body: { kind: 'bank', name: 'ComBank savings', currency: 'LKR', bankCode: 'combank' },
      status: 409,
    },
    {
      name: 'error-403-permission-denied',
      caller: 'demo',
      method: 'POST',
      path: '/v1/devices',
      body: { name: 'iPhone 14 Pro' },
      status: 403,
    },
    { name: 'error-405-method-not-allowed', method: 'PUT', path: '/v1/me', status: 405 },
    {
      name: 'error-413-payload-too-large',
      method: 'POST',
      path: '/v1/transactions',
      body: { amount: { minor: 85_000, currency: 'LKR' }, direction: 'out', description: '<oversized>' },
      status: 413,
    },
    {
      name: 'error-429-rate-limited',
      caller: 'burst',
      method: 'PATCH',
      path: '/v1/me',
      body: { digestHour: 8 },
      status: 429,
    },
    { name: 'error-503-unavailable', caller: 'outage', method: 'GET', path: '/v1/home', status: 503 },
    // A bank's SMS sender bound by number, listed in its one form, and unbound by it (D-132).
    {
      name: 'post-sms-sender',
      method: 'POST',
      path: '/v1/sms-senders',
      body: { sender: '0771234567', accountId: '<account:combank>' },
      status: 200,
    },
    { name: 'get-sms-senders', method: 'GET', path: '/v1/sms-senders', status: 200 },
    { name: 'delete-sms-sender', method: 'DELETE', path: '/v1/sms-senders/%2B94771234567', status: 204 },
    // Start over last: the reset wipes the ledger every step above shares.
    { name: 'get-workspace', method: 'GET', path: '/v1/workspace', status: 200 },
    {
      name: 'patch-me-track-from',
      method: 'PATCH',
      path: '/v1/me',
      body: { trackFrom: '2026-11-01' },
      status: 200,
    },
    {
      name: 'post-workspace-reset',
      method: 'POST',
      path: '/v1/workspace/reset',
      body: { trackFrom: '2026-12-01', confirmation: 'start over' },
      status: 200,
    },
    { name: 'get-account-deletion', method: 'GET', path: '/v1/account/deletion', status: 200 },
    // Explore the demo: the one route nobody signs in for. It answers the demo's one-time token.
    { name: 'post-demo-session', caller: 'none', method: 'POST', path: '/v1/demo/session', status: 200 },
    // Delete account last, as its own user: it takes the account it runs for with it. First it
    // stops at the files (Storage fails), which leaves the account, then it goes.
    {
      name: 'post-account-delete-stopped',
      caller: 'deleter',
      method: 'POST',
      path: '/v1/account/delete',
      body: { confirmation: 'delete my account' },
      storageFaults: { failDelete: 1 },
      status: 200,
    },
    {
      name: 'post-account-delete',
      caller: 'deleter',
      method: 'POST',
      path: '/v1/account/delete',
      body: { confirmation: 'delete my account' },
      status: 200,
    },
  ];
}
