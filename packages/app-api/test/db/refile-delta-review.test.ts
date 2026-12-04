/**
 * Review-20: the fixes to refile after review-19 (b9f79b2..92a3928). Each test seeds its own light
 * user (cash spends, so each rule is a description rule scoped to Cash).
 *
 * - Rule reuse: rules rank newest first among equally specific ones (core compareRules). Reusing an
 *   older identical rule leaves a newer conflicting rule in charge, so a refile that answers "rule:
 *   Groceries" teaches nothing and the next payment goes elsewhere. Creating a rule (as before the
 *   fix) made the owner's latest choice win.
 * - Upper-case ids: only the app-only schemas lower-case them. Bodies that reuse an MCP schema
 *   (add transaction, answer, settle, cash count) still compare an upper-case id against
 *   lower-case place ids.
 * - The guard: preview and write agree on every shape of payment the ledger can hold (passes).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { classify } from '@nett/core/rules/index.ts';
import { ruleFromRow } from '@nett/server/engine/context.ts';
import type { RuleDbRow } from '@nett/server/engine/context.ts';
import { deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApi, errorCode, field, items, text, tickingClock } from './kit.ts';
import type { Api, Reply } from './kit.ts';
import { API_START, seedLightUser, seedRichUser } from './seed.ts';
import type { Seeded } from './seed.ts';

interface Setup {
  seeded: Seeded;
  api: Api;
}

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

async function addSpend(s: Setup, description: string, categoryId: string): Promise<string> {
  const added = await s.api.call(s.seeded.user, 'POST', '/v1/transactions', {
    body: { amount: { minor: 90_000, currency: 'LKR' }, direction: 'out', description, categoryId },
  });
  if (added.status !== 200) throw new Error(`setup: add failed (${added.status})`);
  return text(added, 'id');
}

async function refile(s: Setup, transactionId: string, categoryId: string): Promise<Reply> {
  return s.api.call(s.seeded.user, 'POST', `/v1/transactions/${transactionId}/refile`, {
    body: { categoryId },
  });
}

async function preview(s: Setup, transactionId: string, categoryId: string): Promise<Reply> {
  return s.api.call(s.seeded.user, 'GET', `/v1/transactions/${transactionId}/refile-preview`, {
    query: { categoryId },
  });
}

/** The category the rules file a new cash spend with this description under (the ingest's classify). */
async function nextPaymentFiledUnder(s: Setup, description: string): Promise<string> {
  const rows = await testSql()<RuleDbRow[]>`
    select id, account_id, match_field, match_op, pattern, direction, amount_min_minor, amount_max_minor,
           action, active, created_at
    from nett.rules where owner_id = ${s.seeded.user.userId} and active`;
  const result = classify(
    {
      accountId: ref(s, 'account:cash'),
      direction: 'debit',
      amountMinor: 90_000,
      merchant: null,
      description,
    },
    { rules: rows.map((r) => ruleFromRow(r)), templates: [], history: new Map(), placeCurrencies: new Map() },
  );
  const categoryId =
    result.source === 'rule' && result.action.type === 'categorize' ? result.action.categoryId : null;
  const [row] = await testSql()<{ name: string }[]>`select name from nett.accounts where id = ${categoryId}`;
  return row?.name ?? 'no rule';
}

async function backdateRule(ruleId: string, at: string): Promise<void> {
  await testSql()`update nett.rules set created_at = ${at} where id = ${ruleId}`;
}

async function linesOf(transactionId: string): Promise<string[]> {
  const rows = await testSql()<{ name: string; amount: number; currency: string }[]>`
    select a.name, l.amount_minor::int as amount, l.currency from nett.ledger_lines l
    join nett.accounts a on a.id = l.account_id where l.transaction_id = ${transactionId}`;
  return rows.map((r) => `${r.name} ${r.amount} ${r.currency}`).toSorted();
}

/** A cash spend under Eating out, then re-filed as `action` (no rule). */
async function spendFiledAs(s: Setup, description: string, action: unknown): Promise<string> {
  const id = await addSpend(s, description, ref(s, 'category:eating-out'));
  const edited = await s.api.call(s.seeded.user, 'PATCH', `/v1/transactions/${id}`, {
    body: { classify: action, saveAsRule: false },
  });
  if (edited.status !== 200) throw new Error(`setup: classify failed (${edited.status})`);
  return id;
}

/**
 * Shapes the API cannot make: `twoLines` gets two lines under Eating out; `fx` goes through
 * Currency exchange (LKR out of Cash, USD into Eating out), as a payment abroad is booked.
 */
async function reshape(s: Setup, twoLines: string, fx: string): Promise<void> {
  const owner = s.seeded.user.userId;
  const eatingOut = ref(s, 'category:eating-out');
  const fxClearing = await placeNamed(s.seeded.user, 'Currency exchange');
  await testSql().begin(async (tx) => {
    await tx`update nett.ledger_lines set amount_minor = 40000
             where transaction_id = ${twoLines} and amount_minor = 90000`;
    await tx`insert into nett.ledger_lines (owner_id, transaction_id, account_id, amount_minor, currency, position)
             values (${owner}, ${twoLines}, ${eatingOut}, 50000, 'LKR', 5)`;
    await tx`update nett.ledger_lines set account_id = ${fxClearing}
             where transaction_id = ${fx} and amount_minor = 90000`;
    await tx`insert into nett.ledger_lines (owner_id, transaction_id, account_id, amount_minor, currency, position)
             values (${owner}, ${fx}, ${fxClearing}, -1000, 'USD', 5), (${owner}, ${fx}, ${eatingOut}, 1000, 'USD', 6)`;
  });
}

/** Preview, then write: `preview/write status codes`, and whether a refused write left the lines alone. */
async function previewThenWrite(s: Setup, id: string, categoryId: string): Promise<string> {
  const before = await linesOf(id);
  const told = await preview(s, id, categoryId);
  const done = await refile(s, id, categoryId);
  const after = await linesOf(id);
  const kept = done.status === 200 || after.join('|') === before.join('|');
  return `${told.status}/${done.status} ${errorCode(told)}/${errorCode(done)} ${kept ? 'kept' : 'changed'}`;
}

describe('review-20: refile after the review-19 fixes', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<Setup> {
    const seeded = await seedLightUser(label);
    users.push(seeded.user);
    return { seeded, api: await appApi({ now: tickingClock(API_START) }) };
  }

  it("a reused rule must still be the one that files the merchant's next payment", async () => {
    const s = await setup('review20-precedence');
    const groceries = ref(s, 'category:groceries');
    const eatingOut = ref(s, 'category:eating-out');
    const household = await placeNamed(s.seeded.user, 'Household');
    const [a, b, c] = [
      await addSpend(s, 'Sample bakery', eatingOut),
      await addSpend(s, 'Sample bakery', eatingOut),
      await addSpend(s, 'Sample bakery', eatingOut),
    ];
    // October: the owner files one under Groceries (rule R1). November: another under Household (R2).
    const r1 = await refile(s, a, groceries);
    await backdateRule(text(r1, 'rule', 'id'), '2026-10-01T09:00:00Z');
    const r2 = await refile(s, b, household);
    await backdateRule(text(r2, 'rule', 'id'), '2026-11-01T09:00:00Z');
    // Today: back to Groceries. The answer names a Groceries rule ...
    const r3 = await refile(s, c, groceries);
    expect({
      status: r3.status,
      summary: field(r3, 'rule', 'summary'),
      created: field(r3, 'rule', 'created'),
    }).toStrictEqual({
      status: 200,
      summary: 'Description contains "SAMPLE BAKERY" on Cash -> Groceries',
      created: false,
    });
    // ... so the next Sample bakery payment must be filed under Groceries, not Household.
    await expect(nextPaymentFiledUnder(s, 'Sample bakery')).resolves.toBe('Groceries');
  });

  it('refile and its preview take upper-case ids in path, query and body', async () => {
    const s = await setup('review20-upper-refile');
    const id = await addSpend(s, 'Sample stationery', ref(s, 'category:eating-out'));
    const groceries = ref(s, 'category:groceries').toUpperCase();
    const told = await preview(s, id.toUpperCase(), groceries);
    const done = await refile(s, id.toUpperCase(), groceries);
    expect([told.status, done.status, field(done, 'transaction', 'id')]).toStrictEqual([200, 200, id]);
  });

  it('every body that names a place takes an upper-case id (Swift sends uuidString)', async () => {
    const s = await setup('review20-upper-bodies');
    const up = (name: string): string => ref(s, name).toUpperCase();
    const added = await s.api.call(s.seeded.user, 'POST', '/v1/transactions', {
      body: {
        amount: { minor: 12_000, currency: 'LKR' },
        direction: 'out',
        description: 'Sample kiosk',
        categoryId: up('category:groceries'),
      },
    });
    const settled = await s.api.call(s.seeded.user, 'POST', '/v1/people/settle', {
      body: {
        personId: up('person:ama'),
        amount: { minor: 5000, currency: 'LKR' },
        direction: 'they_paid_me',
        accountId: up('account:combank'),
      },
    });
    const counted = await s.api.call(s.seeded.user, 'POST', '/v1/cash-counts', {
      body: { countedMinor: 0, accountId: up('account:cash') },
    });
    expect({
      add: `${added.status} ${errorCode(added)}`,
      settle: `${settled.status} ${errorCode(settled)}`,
      cashCount: `${counted.status} ${errorCode(counted)}`,
    }).toStrictEqual({ add: '200 ', settle: '200 ', cashCount: '200 ' });
  });

  it('answering a question takes an upper-case category id', async () => {
    const seeded = await seedRichUser('review20-upper-answer');
    users.push(seeded.user);
    const s: Setup = { seeded, api: await appApi({ now: tickingClock(API_START) }) };
    const queue = await s.api.call(seeded.user, 'GET', '/v1/questions', { query: { limit: '200' } });
    const [group] = items(queue, 'groups');
    const questionId = text(group, 'representativeQuestionId');
    const categoryId = ref(s, 'category:groceries').toUpperCase();
    const answered = await s.api.call(seeded.user, 'POST', `/v1/questions/${questionId}/answer`, {
      body: { custom: { type: 'categorize', categoryId }, saveAsRule: false },
    });
    expect(`${answered.status} ${errorCode(answered)}`).toBe('200 ');
  });

  it('the preview answers exactly as the write for every shape of payment', async () => {
    const s = await setup('review20-parity');
    const groceries = ref(s, 'category:groceries');
    const eatingOut = ref(s, 'category:eating-out');
    const plain = await addSpend(s, 'Sample plain', eatingOut);
    const fee = await addSpend(s, 'Sample fee', await placeNamed(s.seeded.user, 'Bank fees'));
    const person = await spendFiledAs(s, 'Sample lent', { type: 'person', personId: ref(s, 'person:ama') });
    const split = await spendFiledAs(s, 'Sample shared', {
      type: 'split',
      categoryId: eatingOut,
      myWeight: 1,
      shares: [{ personId: ref(s, 'person:kamal'), weight: 1 }],
    });
    const transfer = await spendFiledAs(s, 'Sample move', {
      type: 'transfer',
      toAccountId: ref(s, 'account:wallet'),
    });
    const income = await spendFiledAs(s, 'Sample odd', {
      type: 'income',
      incomeAccountId: await placeNamed(s.seeded.user, 'Other income'),
    });
    const twoLines = await addSpend(s, 'Sample twice', eatingOut);
    const fx = await addSpend(s, 'Sample abroad', eatingOut);
    await reshape(s, twoLines, fx);
    // One at a time: each preview is read before its own write.
    const answers = {
      plain: await previewThenWrite(s, plain, groceries),
      fee: await previewThenWrite(s, fee, groceries),
      person: await previewThenWrite(s, person, groceries),
      split: await previewThenWrite(s, split, groceries),
      transfer: await previewThenWrite(s, transfer, groceries),
      income: await previewThenWrite(s, income, groceries),
      twoLines: await previewThenWrite(s, twoLines, groceries),
      fx: await previewThenWrite(s, fx, groceries),
    };
    const refused = '409/409 conflict/conflict kept';
    expect(answers).toStrictEqual({
      plain: '200/200 / kept',
      fee: '200/200 / kept',
      person: refused,
      split: refused,
      transfer: refused,
      income: refused,
      twoLines: refused,
      fx: refused,
    });
  });
});
