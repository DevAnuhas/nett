/**
 * Change category that saves a rule (POST /v1/transactions/:id/refile) and its preview (GET
 * …/refile-preview): the payment is filed, the rule an answer would save is saved, the waiting
 * payments it matches are filed with it, and the preview said exactly that beforehand. Then the
 * app's Undo (undo the rule, re-file the payment back) and the refusals. Each test seeds its own
 * user (the rich scenario: SAMPLE SUPERMARKET is a group of two open questions).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import {
  appApi,
  auditRows,
  errorCode,
  field,
  groupMemberQuestion,
  items,
  text,
  tickingClock,
} from './kit.ts';
import type { Api, Reply } from './kit.ts';
import { API_START, seedRichUser } from './seed.ts';
import type { Seeded } from './seed.ts';

interface Setup {
  seeded: Seeded;
  api: Api;
}

/** A SAMPLE SUPERMARKET payment filed under Eating out (its question answered without a rule), and the one still waiting. */
interface Market {
  filed: string;
  waiting: string;
  waitingQuestion: string;
}

const MARKET_RULE = 'Merchant is "SAMPLE SUPERMARKET" -> Groceries';

function ref(s: Setup, name: string): string {
  const value = s.seeded.refs[name];
  if (value === undefined) throw new Error(`no ref ${name}`);
  return value;
}

function ids(reply: Reply, key: string): string[] {
  return items(reply, key).map(String).toSorted();
}

/** The category lines' place names (the side that is not money). */
function categoryNames(detail: unknown): string[] {
  return items(detail, 'lines')
    .filter((l) => field(l, 'accountKind') === 'expense')
    .map((l) => text(l, 'accountName'));
}

async function questionStatus(questionId: string): Promise<string> {
  const [row] = await testSql()<
    { status: string }[]
  >`select status from nett.questions where id = ${questionId}`;
  if (row === undefined) throw new Error('question missing');
  return row.status;
}

async function openQuestions(transactionId: string): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`
    select count(*)::int as n from nett.questions where transaction_id = ${transactionId} and status = 'open'`;
  if (row === undefined) throw new Error('no count');
  return row.n;
}

async function ruleCount(user: TestUser): Promise<number> {
  const [row] = await testSql()<
    { n: number }[]
  >`select count(*)::int as n from nett.rules where owner_id = ${user.userId}`;
  if (row === undefined) throw new Error('no count');
  return row.n;
}

/** Active rules for the merchant (the refile rule while it stands). */
async function activeMarketRules(user: TestUser): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`
    select count(*)::int as n from nett.rules
    where owner_id = ${user.userId} and active and pattern = 'SAMPLE SUPERMARKET'`;
  if (row === undefined) throw new Error('no count');
  return row.n;
}

async function systemCategory(user: TestUser, role: string): Promise<string> {
  const [row] = await testSql()<{ id: string }[]>`
    select id from nett.accounts where owner_id = ${user.userId} and system_role = ${role}`;
  if (row === undefined) throw new Error(`no ${role}`);
  return row.id;
}

/** Answers one SAMPLE SUPERMARKET member as Eating out without a rule; the other stays waiting. */
async function market(s: Setup): Promise<Market> {
  const queue = await s.api.call(s.seeded.user, 'GET', '/v1/questions', { query: { limit: '200' } });
  const group = items(queue, 'groups').find((g) => field(g, 'label') === 'SAMPLE SUPERMARKET');
  const waitingQuestion = text(group, 'representativeQuestionId');
  const member = await groupMemberQuestion(s.api, s.seeded.user, 'SAMPLE SUPERMARKET');
  const answered = await s.api.call(s.seeded.user, 'POST', `/v1/questions/${member}/answer`, {
    body: { custom: { type: 'categorize', categoryId: ref(s, 'category:eating-out') }, saveAsRule: false },
  });
  if (answered.status !== 200 || field(answered, 'rule') !== null) throw new Error('setup: answer failed');
  const waitingCard = await s.api.call(s.seeded.user, 'GET', `/v1/questions/${waitingQuestion}`);
  return {
    filed: text(answered, 'transactionId'),
    waiting: text(waitingCard, 'transaction', 'id'),
    waitingQuestion,
  };
}

async function preview(s: Setup, transactionId: string, categoryId: string): Promise<Reply> {
  return s.api.call(s.seeded.user, 'GET', `/v1/transactions/${transactionId}/refile-preview`, {
    query: { categoryId },
  });
}

async function refile(s: Setup, transactionId: string, categoryId: string): Promise<Reply> {
  return s.api.call(s.seeded.user, 'POST', `/v1/transactions/${transactionId}/refile`, {
    body: { categoryId },
  });
}

/** A manual cash spend filed under a category (no question). */
async function addSpend(s: Setup, description: string, minor: number, category: string): Promise<string> {
  const added = await s.api.call(s.seeded.user, 'POST', '/v1/transactions', {
    body: {
      amount: { minor, currency: 'LKR' },
      direction: 'out',
      description,
      categoryId: ref(s, category),
    },
  });
  return text(added, 'id');
}

describe('change category with a rule through the app API', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<Setup> {
    const seeded = await seedRichUser(label);
    users.push(seeded.user);
    return { seeded, api: await appApi({ now: tickingClock(API_START), features: { refile: true } }) };
  }

  it('is switched off by default: both routes answer 409 and nothing runs (review-21)', async () => {
    const seeded = await seedRichUser('app-refile-off');
    users.push(seeded.user);
    const s: Setup = { seeded, api: await appApi({ now: tickingClock(API_START) }) };
    const id = await addSpend(s, 'Sample switched off', 900, 'category:eating-out');
    const rulesBefore = await ruleCount(s.seeded.user);
    const told = await preview(s, id, ref(s, 'category:groceries'));
    const done = await refile(s, id, ref(s, 'category:groceries'));
    const detail = await s.api.call(s.seeded.user, 'GET', `/v1/transactions/${id}`);
    expect({
      preview: `${told.status} ${errorCode(told)} ${String(field(told, 'error', 'message'))}`,
      write: `${done.status} ${errorCode(done)} ${String(field(done, 'error', 'message'))}`,
      categories: categoryNames(detail.body),
      rules: await ruleCount(s.seeded.user),
    }).toStrictEqual({
      preview: "409 conflict Change category isn't available yet.",
      write: "409 conflict Change category isn't available yet.",
      categories: ['Eating out'],
      rules: rulesBefore,
    });
  });

  it('previews the merchant rule and the waiting payment it would file, writing nothing', async () => {
    const s = await setup('app-refile-preview');
    const m = await market(s);
    const rulesBefore = await ruleCount(s.seeded.user);
    const told = await preview(s, m.filed, ref(s, 'category:groceries'));
    expect(told.status).toBe(200);
    expect(told.body).toStrictEqual({ rule: { summary: MARKET_RULE }, alsoFiledTransactionIds: [m.waiting] });
    await expect(ruleCount(s.seeded.user)).resolves.toBe(rulesBefore);
    await expect(questionStatus(m.waitingQuestion)).resolves.toBe('open');
  });

  it('reuses the identical active rule on a retried refile instead of stacking a twin (review-19)', async () => {
    const s = await setup('app-refile-twin');
    const m = await market(s);
    const groceries = ref(s, 'category:groceries');
    const first = await refile(s, m.filed, groceries);
    const retried = await refile(s, m.filed, groceries);
    expect({
      statuses: [first.status, retried.status],
      created: [field(first, 'rule', 'created'), field(retried, 'rule', 'created')],
      sameRule: text(retried, 'rule', 'id') === text(first, 'rule', 'id'),
      summary: field(retried, 'rule', 'summary'),
      active: await activeMarketRules(s.seeded.user),
    }).toStrictEqual({
      statuses: [200, 200],
      created: [true, false],
      sameRule: true,
      summary: MARKET_RULE,
      active: 1,
    });
  });

  it("a reused rule survives the app's Undo: only this payment is filed back (created: false)", async () => {
    const s = await setup('app-refile-reused-undo');
    const m = await market(s);
    const groceries = ref(s, 'category:groceries');
    const eatingOut = ref(s, 'category:eating-out');
    // The owner's rule: the first refile saves it (and files the waiting payment with it).
    const first = await refile(s, m.filed, groceries);
    // The other payment is moved to Eating out by hand, then changed to Groceries again.
    await s.api.call(s.seeded.user, 'PATCH', `/v1/transactions/${m.waiting}`, {
      body: { classify: { type: 'categorize', categoryId: eatingOut }, saveAsRule: false },
    });
    const again = await refile(s, m.waiting, groceries);
    // The app's Undo for `again`: it saved no rule, so only the payment goes back.
    const back = await s.api.call(s.seeded.user, 'PATCH', `/v1/transactions/${m.waiting}`, {
      body: { classify: { type: 'categorize', categoryId: eatingOut }, saveAsRule: false },
    });
    const filed = await s.api.call(s.seeded.user, 'GET', `/v1/transactions/${m.filed}`);
    expect({
      created: [field(first, 'rule', 'created'), field(again, 'rule', 'created')],
      sameRule: text(again, 'rule', 'id') === text(first, 'rule', 'id'),
      backCategories: categoryNames(back.body),
      filedCategories: categoryNames(filed.body),
      activeRules: await activeMarketRules(s.seeded.user),
    }).toStrictEqual({
      created: [true, false],
      sameRule: true,
      backCategories: ['Eating out'],
      filedCategories: ['Groceries'],
      activeRules: 1,
    });
  });

  it('files the payment and saves the rule, which files exactly what the preview said', async () => {
    const s = await setup('app-refile');
    const m = await market(s);
    const groceries = ref(s, 'category:groceries');
    const told = await preview(s, m.filed, groceries);
    const done = await refile(s, m.filed, groceries);
    expect({
      status: done.status,
      id: field(done, 'transaction', 'id'),
      categories: categoryNames(field(done, 'transaction')),
      // Not linked to the rule: undoing the rule leaves the payment where the owner put it.
      linkedRule: field(done, 'transaction', 'rule'),
      summary: field(done, 'rule', 'summary'),
    }).toStrictEqual({
      status: 200,
      id: m.filed,
      categories: ['Groceries'],
      linkedRule: null,
      summary: MARKET_RULE,
    });
    expect(ids(done, 'alsoFiledTransactionIds')).toStrictEqual(ids(told, 'alsoFiledTransactionIds'));
    const [rule] = await testSql()<
      { active: boolean; created_via: string; match_field: string; direction: string }[]
    >`
      select active, created_via, match_field, direction from nett.rules where id = ${text(done, 'rule', 'id')}`;
    expect(rule).toStrictEqual({
      active: true,
      created_via: 'manual',
      match_field: 'merchant',
      direction: 'debit',
    });
    const rows = await auditRows(s.seeded.user, (r) => [
      r.action,
      r.outcome,
      r.target_type,
      r.target_id,
      r.detail,
    ]);
    expect(rows.filter((r) => r[0] === 'app.refile_transaction')).toStrictEqual([
      ['app.refile_transaction', 'ok', 'transaction', m.filed, { filed: 1, rule: 'saved' }],
    ]);
  });

  it('the waiting payment is filed by the rule and its question auto-resolves', async () => {
    const s = await setup('app-refile-waiting');
    const m = await market(s);
    const done = await refile(s, m.filed, ref(s, 'category:groceries'));
    const waiting = await s.api.call(s.seeded.user, 'GET', `/v1/transactions/${m.waiting}`);
    expect(categoryNames(waiting.body)).toStrictEqual(['Groceries']);
    expect(field(waiting, 'rule', 'id')).toBe(text(done, 'rule', 'id'));
    await expect(questionStatus(m.waitingQuestion)).resolves.toBe('auto_resolved');
  });

  it("the app's Undo, step 1: undoing the rule sends what it filed back to Questions and leaves the payment", async () => {
    const s = await setup('app-refile-undo');
    const m = await market(s);
    const saved = await refile(s, m.filed, ref(s, 'category:groceries'));
    const ruleId = text(saved, 'rule', 'id');
    const undone = await s.api.call(s.seeded.user, 'POST', `/v1/rules/${ruleId}/undo`);
    // Created by this refile, so the app's Undo removes it.
    expect({ created: field(saved, 'rule', 'created'), undone: undone.body }).toStrictEqual({
      created: true,
      undone: { ruleId, revertedTransactionIds: [m.waiting] },
    });
    const kept = await s.api.call(s.seeded.user, 'GET', `/v1/transactions/${m.filed}`);
    const waiting = await s.api.call(s.seeded.user, 'GET', `/v1/transactions/${m.waiting}`);
    expect({
      keptCategories: categoryNames(kept.body),
      keptQuestion: field(kept, 'questionId'),
      waitingCategories: categoryNames(waiting.body),
      waitingRule: field(waiting, 'rule'),
    }).toStrictEqual({
      keptCategories: ['Groceries'],
      keptQuestion: null,
      waitingCategories: ['Uncategorised'],
      waitingRule: null,
    });
    // A fresh question; the one the rule auto-resolved stays closed.
    await expect(openQuestions(m.waiting)).resolves.toBe(1);
    await expect(questionStatus(m.waitingQuestion)).resolves.toBe('auto_resolved');
    await expect(activeMarketRules(s.seeded.user)).resolves.toBe(0);
  });

  it("the app's Undo, step 2: the payment is re-filed under its previous category, saving no rule", async () => {
    const s = await setup('app-refile-undo-back');
    const m = await market(s);
    const ruleId = text(await refile(s, m.filed, ref(s, 'category:groceries')), 'rule', 'id');
    await s.api.call(s.seeded.user, 'POST', `/v1/rules/${ruleId}/undo`);
    const rulesAfterUndo = await ruleCount(s.seeded.user);
    const back = await s.api.call(s.seeded.user, 'PATCH', `/v1/transactions/${m.filed}`, {
      body: {
        classify: { type: 'categorize', categoryId: ref(s, 'category:eating-out') },
        saveAsRule: false,
      },
    });
    expect(back.status).toBe(200);
    expect(categoryNames(back.body)).toStrictEqual(['Eating out']);
    await expect(ruleCount(s.seeded.user)).resolves.toBe(rulesAfterUndo);
    await expect(activeMarketRules(s.seeded.user)).resolves.toBe(0);
  });

  it('with nothing safe to match: the preview says no rule, and only the payment is filed', async () => {
    const s = await setup('app-refile-norule');
    const id = await addSpend(s, 'Q 7781', 42_000, 'category:eating-out');
    const rulesBefore = await ruleCount(s.seeded.user);
    const told = await preview(s, id, ref(s, 'category:groceries'));
    const done = await refile(s, id, ref(s, 'category:groceries'));
    expect(told.body).toStrictEqual({ rule: null, alsoFiledTransactionIds: [] });
    expect({
      status: done.status,
      rule: field(done, 'rule'),
      alsoFiled: items(done, 'alsoFiledTransactionIds'),
      categories: categoryNames(field(done, 'transaction')),
    }).toStrictEqual({ status: 200, rule: null, alsoFiled: [], categories: ['Groceries'] });
    await expect(ruleCount(s.seeded.user)).resolves.toBe(rulesBefore);
    const rows = await auditRows(s.seeded.user, (r) => [r.action, r.detail]);
    expect(rows.filter((r) => r[0] === 'app.refile_transaction')).toStrictEqual([
      ['app.refile_transaction', { filed: 0, rule: 'none' }],
    ]);
  });

  it('a description rule is scoped to the place and leaves payments already filed alone', async () => {
    const s = await setup('app-refile-description');
    const first = await addSpend(s, 'Sample parking', 30_000, 'category:transport');
    const second = await addSpend(s, 'Sample parking', 31_000, 'category:transport');
    const told = await preview(s, first, ref(s, 'category:groceries'));
    expect(told.body).toStrictEqual({
      rule: { summary: 'Description contains "SAMPLE PARKING" on Cash -> Groceries' },
      alsoFiledTransactionIds: [],
    });
    await refile(s, first, ref(s, 'category:groceries'));
    const other = await s.api.call(s.seeded.user, 'GET', `/v1/transactions/${second}`);
    expect(categoryNames(other.body)).toStrictEqual(['Transport']);
  });

  it('refuses a payment with an open question, a void one, and categories that answer nothing; audits each', async () => {
    const s = await setup('app-refile-refused');
    const groceries = ref(s, 'category:groceries');
    const m = await market(s);
    const voided = await addSpend(s, 'Sample tea', 9900, 'category:groceries');
    await s.api.call(s.seeded.user, 'POST', `/v1/transactions/${voided}/void`, {
      body: { reason: 'Entered twice' },
    });
    const rulesBefore = await ruleCount(s.seeded.user);
    const cases: [string, string][] = [
      [m.waiting, groceries], // an open question: answered in Questions
      [voided, groceries],
      [m.filed, await systemCategory(s.seeded.user, 'uncategorised')],
      [m.filed, ref(s, 'income:salary')],
      [m.filed, crypto.randomUUID()],
      [crypto.randomUUID(), groceries],
    ];
    const answers: string[] = [];
    for (const [txn, category] of cases) {
      // oxlint-disable-next-line no-await-in-loop -- one call at a time keeps the audit order readable
      for (const reply of [await preview(s, txn, category), await refile(s, txn, category)]) {
        answers.push(`${reply.status} ${errorCode(reply)}`);
      }
    }
    expect(answers).toStrictEqual(
      [
        '409 conflict',
        '409 conflict',
        '400 invalid_input',
        '400 invalid_input',
        '404 not_found',
        '404 not_found',
      ].flatMap((a) => [a, a]),
    );
    await expect(ruleCount(s.seeded.user)).resolves.toBe(rulesBefore);
    await expect(questionStatus(m.waitingQuestion)).resolves.toBe('open');
    // Every refused write is audited (B-004).
    const rows = await auditRows(s.seeded.user, (r) => [r.action, r.outcome]);
    expect(rows.filter((r) => r[0] === 'app.refile_transaction')).toStrictEqual(
      cases.map(() => ['app.refile_transaction', 'error']),
    );
  });

  it('refuses malformed input before the database', async () => {
    const s = await setup('app-refile-input');
    const m = await market(s);
    const groceries = ref(s, 'category:groceries');
    const replies = await Promise.all([
      s.api.call(s.seeded.user, 'GET', `/v1/transactions/${m.filed}/refile-preview`),
      s.api.call(s.seeded.user, 'GET', `/v1/transactions/${m.filed}/refile-preview`, {
        query: { categoryId: 'groceries' },
      }),
      s.api.call(s.seeded.user, 'GET', `/v1/transactions/${m.filed}/refile-preview`, {
        query: { categoryId: groceries, saveAsRule: 'true' },
      }),
      s.api.call(s.seeded.user, 'POST', `/v1/transactions/${m.filed}/refile`, { body: {} }),
      s.api.call(s.seeded.user, 'POST', `/v1/transactions/${m.filed}/refile`, {
        body: { categoryId: groceries, saveAsRule: false },
      }),
      s.api.call(s.seeded.user, 'POST', '/v1/transactions/not-a-uuid/refile', {
        body: { categoryId: groceries },
      }),
    ]);
    expect(replies.map((r) => `${r.status} ${errorCode(r)}`)).toStrictEqual([
      '400 invalid_input',
      '400 invalid_input',
      '400 invalid_input',
      '400 invalid_input',
      '400 invalid_input',
      '404 not_found',
    ]);
  });

  it("never touches another user's payment or category", async () => {
    const owner = await setup('app-refile-owner');
    const other = await setup('app-refile-other');
    const m = await market(owner);
    const replies = await Promise.all([
      preview(other, m.filed, ref(other, 'category:groceries')),
      refile(other, m.filed, ref(other, 'category:groceries')),
      refile(owner, m.filed, ref(other, 'category:groceries')),
    ]);
    expect(replies.map((r) => `${r.status} ${errorCode(r)}`)).toStrictEqual([
      '404 not_found',
      '404 not_found',
      '404 not_found',
    ]);
    const kept = await owner.api.call(owner.seeded.user, 'GET', `/v1/transactions/${m.filed}`);
    expect(categoryNames(kept.body)).toStrictEqual(['Eating out']);
  });
});
