/**
 * Refile's rule ranking, the review-21 fix (src/refile-rule.ts): when the rule that files a payment
 * is more specific than the rule `ruleFromAnswer` would derive, the rule saved takes its match
 * (place, field, op, pattern, direction, amount bounds) with the new category, so it files the next
 * payment like this one there. For each shape: the preview names the same rule and the same waiting
 * payments as the write, and the next payment goes under the new category. Refile runs switched on.
 *
 * Each test seeds its own user. The light user's spends are Cash spends without a merchant (each
 * rule is a description rule on Cash); the rich user has SAMPLE SUPERMARKET card payments (merchant
 * rules). Waiting payments are spends given an open categorize question, as the ingest leaves them.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { classify } from '@nett/core/rules/index.ts';
import type { ClassifySubject } from '@nett/core/rules/index.ts';
import { ruleFromRow } from '@nett/server/engine/context.ts';
import type { RuleDbRow } from '@nett/server/engine/context.ts';
import { deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApi, field, groupMemberQuestion, items, text, tickingClock } from './kit.ts';
import type { Api, Reply } from './kit.ts';
import { API_START, seedLightUser, seedRichUser } from './seed.ts';
import type { Seeded } from './seed.ts';

interface Setup {
  seeded: Seeded;
  api: Api;
}

/** An owner's rule on money out, as the web's Rules page or an earlier answer saves one. */
interface RuleShape {
  accountId: string | null;
  matchField?: 'description' | 'merchant';
  matchOp: 'equals' | 'starts_with' | 'contains';
  pattern: string;
  amountMaxMinor?: number;
  categoryId: string;
  createdAt: string;
}

/** The saved rule's row, as the next payment is matched against it. */
interface SavedRule {
  account_id: string | null;
  match_field: string;
  match_op: string;
  pattern: string;
  direction: string;
  amount_min_minor: number | null;
  amount_max_minor: number | null;
  category_id: string;
  active: boolean;
}

const SPEND_MINOR = 90_000;

function ref(s: Setup, name: string): string {
  const value = s.seeded.refs[name];
  if (value === undefined) throw new Error(`no ref ${name}`);
  return value;
}

async function placeNamed(user: TestUser, name: string): Promise<string> {
  const [row] = await testSql()<{ id: string }[]>`
    select id from nett.accounts where owner_id = ${user.userId} and name = ${name}`;
  if (row === undefined) throw new Error(`no place ${name}`);
  return row.id;
}

/** A Cash spend filed under Eating out by hand (no question). */
async function addSpend(s: Setup, description: string, minor = SPEND_MINOR): Promise<string> {
  const added = await s.api.call(s.seeded.user, 'POST', '/v1/transactions', {
    body: {
      amount: { minor, currency: 'LKR' },
      direction: 'out',
      description,
      categoryId: ref(s, 'category:eating-out'),
    },
  });
  if (added.status !== 200) throw new Error(`setup: add failed (${added.status})`);
  return text(added, 'id');
}

/** A Cash spend still waiting in Questions: an open categorize question on it. */
async function waitingSpend(s: Setup, description: string, minor = SPEND_MINOR): Promise<string> {
  const id = await addSpend(s, description, minor);
  await testSql()`
    insert into nett.questions (owner_id, kind, prompt, options, transaction_id)
    values (${s.seeded.user.userId}, 'categorize', 'What was this?', ${testSql().json([])}, ${id})`;
  return id;
}

async function openQuestions(transactionId: string): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`
    select count(*)::int as n from nett.questions where transaction_id = ${transactionId} and status = 'open'`;
  return row?.n ?? 0;
}

async function insertRule(s: Setup, rule: RuleShape): Promise<string> {
  const [row] = await testSql()<{ id: string }[]>`
    insert into nett.rules (owner_id, account_id, match_field, match_op, pattern, direction,
                            amount_max_minor, action, created_via, created_at)
    values (${s.seeded.user.userId}, ${rule.accountId}, ${rule.matchField ?? 'description'}, ${rule.matchOp},
            ${rule.pattern}, 'debit', ${rule.amountMaxMinor ?? null},
            ${testSql().json({ type: 'categorize', categoryId: rule.categoryId })}, 'manual', ${rule.createdAt})
    returning id`;
  if (row === undefined) throw new Error('setup: rule not saved');
  return row.id;
}

async function savedRule(ruleId: string): Promise<SavedRule | undefined> {
  const [row] = await testSql()<SavedRule[]>`
    select account_id, match_field, match_op, pattern, direction, amount_min_minor::int as amount_min_minor,
           amount_max_minor::int as amount_max_minor, action->>'categoryId' as category_id, active
    from nett.rules where id = ${ruleId}`;
  return row;
}

async function activeRules(user: TestUser): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`
    select count(*)::int as n from nett.rules where owner_id = ${user.userId} and active`;
  return row?.n ?? 0;
}

/** A Cash spend like the ones these tests refile. */
function cashSpend(s: Setup, description: string, minor = SPEND_MINOR): ClassifySubject {
  return {
    accountId: ref(s, 'account:cash'),
    direction: 'debit',
    amountMinor: minor,
    merchant: null,
    description,
  };
}

/** The category the active rules file a new payment like `subject` under (ingest's classify). */
async function nextPaymentFiledUnder(s: Setup, subject: ClassifySubject): Promise<string> {
  const rows = await testSql()<RuleDbRow[]>`
    select id, account_id, match_field, match_op, pattern, direction, amount_min_minor, amount_max_minor,
           action, active, created_at
    from nett.rules where owner_id = ${s.seeded.user.userId} and active`;
  const result = classify(subject, {
    rules: rows.map((r) => ruleFromRow(r)),
    templates: [],
    history: new Map(),
    placeCurrencies: new Map(),
  });
  const categoryId =
    result.source === 'rule' && result.action.type === 'categorize' ? result.action.categoryId : null;
  const [row] = await testSql()<{ name: string }[]>`select name from nett.accounts where id = ${categoryId}`;
  return row?.name ?? 'no rule';
}

/** The place a payment's money left (its negative line). */
async function paidFromPlace(transactionId: string): Promise<{ id: string; name: string }> {
  const [row] = await testSql()<{ id: string; name: string }[]>`
    select a.id, a.name from nett.ledger_lines l join nett.accounts a on a.id = l.account_id
    where l.transaction_id = ${transactionId} and l.amount_minor < 0`;
  if (row === undefined) throw new Error('setup: no money line');
  return row;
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

function ids(reply: Reply, key: string): string[] {
  return items(reply, key).map(String).toSorted();
}

/** What the preview said, then what the write did: the rule's summary and the other payments it filed. */
async function previewThenRefile(
  s: Setup,
  transactionId: string,
  categoryId: string,
): Promise<{ told: Reply; done: Reply; same: boolean }> {
  const told = await preview(s, transactionId, categoryId);
  const done = await refile(s, transactionId, categoryId);
  const same =
    told.status === 200 &&
    done.status === 200 &&
    field(told, 'rule', 'summary') === field(done, 'rule', 'summary') &&
    ids(told, 'alsoFiledTransactionIds').join(',') === ids(done, 'alsoFiledTransactionIds').join(',');
  return { told, done, same };
}

describe("refile's rule wins over a more specific rule (review-21 fix)", () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string, rich = false): Promise<Setup> {
    const seeded = rich ? await seedRichUser(label) : await seedLightUser(label);
    users.push(seeded.user);
    return { seeded, api: await appApi({ now: tickingClock(API_START), features: { refile: true } }) };
  }

  it('a more specific rule above an identical one: the rule saved takes its match, files what the preview said, Undo restores', async () => {
    const s = await setup('ranking-above-identical');
    const groceries = ref(s, 'category:groceries');
    const household = await placeNamed(s.seeded.user, 'Household');
    const cash = ref(s, 'account:cash');
    const identical = await insertRule(s, {
      accountId: cash,
      matchOp: 'contains',
      pattern: 'SAMPLE BAKERY',
      categoryId: groceries,
      createdAt: '2026-09-01T09:00:00Z',
    });
    await insertRule(s, {
      accountId: cash,
      matchOp: 'starts_with',
      pattern: 'SAMPLE BAKERY',
      categoryId: household,
      createdAt: '2026-10-01T09:00:00Z',
    });
    const id = await addSpend(s, 'Sample bakery');
    // The saved rule (starts with) files the annex; the draft (contains) would have filed both.
    const annex = await waitingSpend(s, 'Sample bakery annex');
    const fresh = await waitingSpend(s, 'Fresh sample bakery');
    const { told, done, same } = await previewThenRefile(s, id, groceries);
    const ruleId = text(done, 'rule', 'id');
    const identicalAfter = await savedRule(identical);
    expect({
      same,
      summary: field(done, 'rule', 'summary'),
      created: field(done, 'rule', 'created'),
      reusedIdentical: ruleId === identical,
      alsoFiled: ids(told, 'alsoFiledTransactionIds'),
      saved: await savedRule(ruleId),
      identicalKept: identicalAfter?.active,
      freshStillWaiting: await openQuestions(fresh),
      next: await nextPaymentFiledUnder(s, cashSpend(s, 'Sample bakery')),
    }).toStrictEqual({
      same: true,
      summary: 'Description starts with "SAMPLE BAKERY" on Cash -> Groceries',
      created: true,
      reusedIdentical: false,
      alsoFiled: [annex],
      saved: {
        account_id: cash,
        match_field: 'description',
        match_op: 'starts_with',
        pattern: 'SAMPLE BAKERY',
        direction: 'debit',
        amount_min_minor: null,
        amount_max_minor: null,
        category_id: groceries,
        active: true,
      },
      identicalKept: true,
      freshStillWaiting: 1,
      next: 'Groceries',
    });
    const undone = await s.api.call(s.seeded.user, 'POST', `/v1/rules/${ruleId}/undo`);
    expect({
      undo: undone.status,
      next: await nextPaymentFiledUnder(s, cashSpend(s, 'Sample bakery')),
      annexBackInQuestions: await openQuestions(annex),
    }).toStrictEqual({ undo: 200, next: 'Household', annexBackInQuestions: 1 });
  });

  it('a more specific rule that already files under the category is reused: created false, nothing saved', async () => {
    const s = await setup('ranking-reuse-specific');
    const groceries = ref(s, 'category:groceries');
    const specific = await insertRule(s, {
      accountId: ref(s, 'account:cash'),
      matchOp: 'starts_with',
      pattern: 'SAMPLE BAKERY',
      categoryId: groceries,
      createdAt: '2026-10-01T09:00:00Z',
    });
    const id = await addSpend(s, 'Sample bakery');
    const annex = await waitingSpend(s, 'Sample bakery annex');
    const rulesBefore = await activeRules(s.seeded.user);
    const { told, done, same } = await previewThenRefile(s, id, groceries);
    expect({
      same,
      summary: field(done, 'rule', 'summary'),
      created: field(done, 'rule', 'created'),
      reused: text(done, 'rule', 'id') === specific,
      alsoFiled: ids(told, 'alsoFiledTransactionIds'),
      rules: await activeRules(s.seeded.user),
    }).toStrictEqual({
      same: true,
      summary: 'Description starts with "SAMPLE BAKERY" on Cash -> Groceries',
      created: false,
      reused: true,
      alsoFiled: [annex],
      rules: rulesBefore,
    });
  });

  it('an amount-bounded rule above: the rule saved keeps its bounds and files only payments within them', async () => {
    const s = await setup('ranking-bounded');
    const groceries = ref(s, 'category:groceries');
    await insertRule(s, {
      accountId: ref(s, 'account:cash'),
      matchOp: 'starts_with',
      pattern: 'SAMPLE GROCER',
      amountMaxMinor: 100_000,
      categoryId: await placeNamed(s.seeded.user, 'Household'),
      createdAt: '2026-10-01T09:00:00Z',
    });
    const id = await addSpend(s, 'Sample grocer');
    const within = await waitingSpend(s, 'Sample grocer', 50_000);
    await waitingSpend(s, 'Sample grocer', 150_000);
    const { told, done, same } = await previewThenRefile(s, id, groceries);
    expect({
      same,
      created: field(done, 'rule', 'created'),
      alsoFiled: ids(told, 'alsoFiledTransactionIds'),
      bounds: await savedRule(text(done, 'rule', 'id')).then((r) => [
        r?.amount_min_minor,
        r?.amount_max_minor,
      ]),
      next: await nextPaymentFiledUnder(s, cashSpend(s, 'Sample grocer')),
    }).toStrictEqual({
      same: true,
      created: true,
      alsoFiled: [within],
      bounds: [null, 100_000],
      next: 'Groceries',
    });
  });

  it("a place-scoped rule above the merchant rule on any place: the rule saved is scoped to the payment's place", async () => {
    const s = await setup('ranking-place-scoped', true);
    const groceries = ref(s, 'category:groceries');
    const queue = await s.api.call(s.seeded.user, 'GET', '/v1/questions', { query: { limit: '200' } });
    const group = items(queue, 'groups').find((g) => field(g, 'label') === 'SAMPLE SUPERMARKET');
    const waitingCard = await s.api.call(
      s.seeded.user,
      'GET',
      `/v1/questions/${text(group, 'representativeQuestionId')}`,
    );
    const waiting = text(waitingCard, 'transaction', 'id');
    // The other SAMPLE SUPERMARKET payment, filed under Eating out by its answer (no rule).
    const member = await groupMemberQuestion(s.api, s.seeded.user, 'SAMPLE SUPERMARKET');
    const answered = await s.api.call(s.seeded.user, 'POST', `/v1/questions/${member}/answer`, {
      body: { custom: { type: 'categorize', categoryId: ref(s, 'category:eating-out') }, saveAsRule: false },
    });
    const filed = text(answered, 'transactionId');
    const paidFrom = await paidFromPlace(filed);
    await insertRule(s, {
      accountId: paidFrom.id,
      matchField: 'merchant',
      matchOp: 'equals',
      pattern: 'SAMPLE SUPERMARKET',
      categoryId: await placeNamed(s.seeded.user, 'Household'),
      createdAt: '2026-10-01T09:00:00Z',
    });
    const { told, done, same } = await previewThenRefile(s, filed, groceries);
    const next: ClassifySubject = {
      accountId: paidFrom.id,
      direction: 'debit',
      amountMinor: 500_000,
      merchant: 'SAMPLE SUPERMARKET',
      description: 'PURCHASE SAMPLE SUPERMARKET',
    };
    expect({
      same,
      summary: field(done, 'rule', 'summary'),
      created: field(done, 'rule', 'created'),
      alsoFiled: ids(told, 'alsoFiledTransactionIds'),
      next: await nextPaymentFiledUnder(s, next),
    }).toStrictEqual({
      same: true,
      summary: `Merchant is "SAMPLE SUPERMARKET" on ${paidFrom.name} -> Groceries`,
      created: true,
      alsoFiled: [waiting],
      next: 'Groceries',
    });
  });

  it('two refiles at once that would save the same rule from different drafts save it once (the lock follows it)', async () => {
    const s = await setup('ranking-concurrent');
    const groceries = ref(s, 'category:groceries');
    // Drafts differ (contains "SAMPLE BAKERY" / "SAMPLE BAKERY ANNEX"); both lose to this rule,
    // so both refiles would save its match under Groceries.
    await insertRule(s, {
      accountId: ref(s, 'account:cash'),
      matchOp: 'starts_with',
      pattern: 'SAMPLE BAKERY',
      categoryId: await placeNamed(s.seeded.user, 'Household'),
      createdAt: '2026-10-01T09:00:00Z',
    });
    const [a, b] = [await addSpend(s, 'Sample bakery'), await addSpend(s, 'Sample bakery annex')];
    const [one, two] = await Promise.all([refile(s, a, groceries), refile(s, b, groceries)]);
    const [count] = await testSql()<{ n: number }[]>`
      select count(*)::int as n from nett.rules
      where owner_id = ${s.seeded.user.userId} and active and match_op = 'starts_with'
        and action = ${testSql().json({ type: 'categorize', categoryId: groceries })}::jsonb`;
    expect({
      statuses: [one.status, two.status],
      created: [field(one, 'rule', 'created'), field(two, 'rule', 'created')].map(String).toSorted(),
      sameRule: text(one, 'rule', 'id') === text(two, 'rule', 'id'),
      groceriesRules: count?.n,
    }).toStrictEqual({ statuses: [200, 200], created: ['false', 'true'], sameRule: true, groceriesRules: 1 });
  });
});
