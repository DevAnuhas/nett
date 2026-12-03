/**
 * Question groups against Postgres (contracts-5 §A): keys set when questions are raised, the
 * grouped queue and its progress, answerGroup (atomic, one rule) and undo. Each test owns its user.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ingestSms } from '../../../src/ingest.ts';
import { importStatement } from '../../../src/imports.ts';
import { answerGroup, getReviewQueue, listOpenQuestions, listRules, undoRule } from '../../../src/review.ts';
import type { QuestionGroup, ReviewQueue } from '../../../src/contracts.ts';
import { NettError } from '../../../src/errors.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, linesOf, NOW, placeId, questionsOf, transactionsOf } from './helpers.ts';
import { sms, statementFile, testBank } from './testbank.ts';
import type { FileRow } from './testbank.ts';

const ACCOUNT = '8000000001';
const OTHER_ACCOUNT = '8000000002';
const DOLLAR_ACCOUNT = '8000000003';
const OPENING = 10_000_000;
const MART = 'm:debit:SAMPLE MART';
const CAFE = 'm:debit:SAMPLE CAFE';

const NOVEMBER: FileRow[] = [
  { date: '2026-11-03', desc: 'PURCHASE SAMPLE CAFE', amount: -85_000 },
  { date: '2026-11-05', desc: 'PURCHASE SAMPLE MART', amount: -300_000 },
  { date: '2026-11-10', desc: 'PURCHASE SAMPLE CAFE', amount: -92_000 },
  { date: '2026-11-12', desc: 'PURCHASE SAMPLE BOOKS', amount: -10_000 },
  { date: '2026-11-20', desc: 'PURCHASE SAMPLE CAFE', amount: -40_000 },
  { date: '2026-11-25', desc: 'PURCHASE SAMPLE MART', amount: -250_000 },
];

async function importRows(
  user: TestUser,
  rows: readonly FileRow[],
  opts: { account?: string; opening?: number; period?: [string, string]; currency?: string } = {},
) {
  const period = opts.period ?? ['2026-11-01', '2026-11-30'];
  const bytes = statementFile({
    account: opts.account ?? ACCOUNT,
    opening: opts.opening ?? OPENING,
    period,
    rows,
    currency: opts.currency,
  });
  return asUser(
    user,
    async (ctx) =>
      importStatement(ctx, { fileName: `${period[0]}.txt`, bytes, mimeType: 'text/plain', via: 'test' }),
    { now: NOW },
  );
}

async function queueOf(user: TestUser, limit?: number): Promise<ReviewQueue> {
  return asUser(user, async (ctx) => getReviewQueue(ctx, limit === undefined ? {} : { limit }), { now: NOW });
}

/** The open questions' group keys by their transaction's description. */
async function keysOf(user: TestUser): Promise<[string, string | null][]> {
  return asUser(user, async (ctx) => {
    const rows = await ctx.tx<{ description: string; group_key: string | null }[]>`
      select t.description, q.group_key from nett.questions q join nett.transactions t on t.id = q.transaction_id
      where q.status = 'open' order by t.purchase_date, t.id`;
    return rows.map((r) => [r.description, r.group_key]);
  });
}

async function category(user: TestUser, name: string): Promise<{ type: 'categorize'; categoryId: string }> {
  return { type: 'categorize', categoryId: await asUser(user, async (ctx) => placeId(ctx, name)) };
}

async function groupsOf(user: TestUser): Promise<QuestionGroup[]> {
  const queue = await queueOf(user);
  return queue.groups;
}

/** The open questions about payments with this description, oldest payment first. */
async function openAbout(user: TestUser, description: string): Promise<{ id: string; txn: string }[]> {
  return asUser(user, async (ctx) => [
    ...(await ctx.tx<{ id: string; txn: string }[]>`
      select q.id, q.transaction_id as txn from nett.questions q join nett.transactions t on t.id = q.transaction_id
      where q.status = 'open' and t.description = ${description} order by t.purchase_date, t.id`),
  ]);
}

/** The group's option that files into this category. */
function optionFor(group: QuestionGroup | undefined, categoryId: string): string {
  const option = group?.options.find(
    (o) => o.action.type === 'categorize' && o.action.categoryId === categoryId,
  );
  if (option === undefined) throw new Error('no option for that category');
  return option.id;
}

async function countOf(user: TestUser, status: string): Promise<number> {
  const rows = await questionsOf(user, status);
  return rows.length;
}

async function rulesOf(user: TestUser): Promise<[string, number][]> {
  const rules = await asUser(user, async (ctx) => listRules(ctx));
  return rules.map((r) => [r.summary, r.hitCount]);
}

/** The error code a call fails with ('ok' when it does not fail). */
async function outcome(call: Promise<unknown>): Promise<string> {
  try {
    await call;
    return 'ok';
  } catch (error) {
    return error instanceof NettError ? error.code : String(error);
  }
}

const shop = (date: string): FileRow => ({ date, desc: 'PURCHASE SAMPLE SHOP', amount: -50_000 });
const topUp = (date: string, amount: number): FileRow => ({ date, desc: 'PURCHASE SAMPLE TOPUP', amount });

/** Transactions (by id) with their description and the rule that filed them. */
async function ruleIdsOf(user: TestUser, ids: readonly string[]): Promise<(string | null)[]> {
  const txns = await transactionsOf(user);
  return ids.map((id) => txns.find((t) => t.id === id)?.rule_id ?? null);
}

describe('question groups', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<{ user: TestUser; bank: string }> {
    const user = await createTestUser(label);
    users.push(user);
    const bank = await createBank(user, {
      name: 'Test savings',
      aliases: [
        { kind: 'account_number', value: ACCOUNT },
        { kind: 'card_last4', value: '1234' },
      ],
    });
    return { user, bank };
  }

  it('keys questions when raised; groups by total, then the singles, with progress', async () => {
    const { user } = await setup('grp-queue');
    await importRows(user, NOVEMBER);
    const queue = await queueOf(user);
    expect({
      groups: queue.groups.map((g) => ({
        key: g.key,
        label: g.label,
        kind: g.kind,
        count: g.count,
        total: g.total,
        dates: [g.firstDate, g.lastDate],
        sample: g.sample.map((s) => s.purchaseDate),
      })),
      singles: queue.singles.map((s) => s.transaction?.description),
      progress: queue.progress,
    }).toStrictEqual({
      groups: [
        {
          key: MART,
          label: 'SAMPLE MART',
          kind: 'categorize',
          count: 2,
          total: { minor: 550_000, currency: 'LKR' },
          dates: ['2026-11-05', '2026-11-25'],
          sample: ['2026-11-25', '2026-11-05'],
        },
        {
          key: CAFE,
          label: 'SAMPLE CAFE',
          kind: 'categorize',
          count: 3,
          total: { minor: 217_000, currency: 'LKR' },
          dates: ['2026-11-03', '2026-11-20'],
          sample: ['2026-11-20', '2026-11-10', '2026-11-03'],
        },
      ],
      singles: ['PURCHASE SAMPLE BOOKS'],
      progress: { taught: 0, total: 2 },
    });
    await expect(keysOf(user)).resolves.toStrictEqual([
      ['PURCHASE SAMPLE CAFE', CAFE],
      ['PURCHASE SAMPLE MART', MART],
      ['PURCHASE SAMPLE CAFE', CAFE],
      ['PURCHASE SAMPLE BOOKS', 'm:debit:SAMPLE BOOKS'],
      ['PURCHASE SAMPLE CAFE', CAFE],
      ['PURCHASE SAMPLE MART', MART],
    ]);
  });

  it('shows the newest member as the representative, with its options', async () => {
    const { user } = await setup('grp-rep');
    await importRows(user, NOVEMBER);
    const [mart] = await groupsOf(user);
    const open = await asUser(user, async (ctx) => listOpenQuestions(ctx));
    const representative = open.find((q) => q.id === mart?.representativeQuestionId);
    expect([representative?.transaction?.purchaseDate, mart?.options, mart?.bestOptionId]).toStrictEqual([
      '2026-11-25',
      representative?.options,
      representative?.bestOptionId,
    ]);
  });

  it('caps groups and singles together, groups first', async () => {
    const { user } = await setup('grp-limit');
    await importRows(user, NOVEMBER);
    const [one, three] = [await queueOf(user, 1), await queueOf(user, 3)];
    expect([
      [one.groups.map((g) => g.key), one.singles.length, one.progress],
      [three.groups.map((g) => g.key), three.singles.length],
    ]).toStrictEqual([
      [[MART], 0, { taught: 0, total: 2 }],
      [[MART, CAFE], 1],
    ]);
  });

  it('answers a whole group at once: every member filed, one rule, the queue moves on', async () => {
    const { user } = await setup('grp-answer');
    await importRows(user, NOVEMBER);
    const members = await openAbout(user, 'PURCHASE SAMPLE MART');
    const groceries = await category(user, 'Groceries');
    const result = await asUser(
      user,
      async (ctx) => answerGroup(ctx, { groupKey: MART, answer: { custom: groceries } }),
      { now: NOW },
    );
    const txnIds = members.map((m) => m.txn);
    expect({
      groupKey: result.groupKey,
      rule: result.rule.summary,
      resolved: result.resolvedQuestionIds.toSorted(),
      transactions: result.transactionIds.toSorted(),
    }).toStrictEqual({
      groupKey: MART,
      rule: 'Merchant is "SAMPLE MART" -> Groceries',
      resolved: members.map((m) => m.id).toSorted(),
      transactions: txnIds.toSorted(),
    });
    // Oldest payment first (openAbout's order).
    await expect(Promise.all(txnIds.map(async (id) => linesOf(user, id)))).resolves.toStrictEqual([
      [
        ['Test savings', -300_000],
        ['Groceries', 300_000],
      ],
      [
        ['Test savings', -250_000],
        ['Groceries', 250_000],
      ],
    ]);
    const after = await queueOf(user);
    const answered = await questionsOf(user, 'answered');
    expect({
      rules: await rulesOf(user),
      stamped: await ruleIdsOf(user, txnIds),
      answered: answered.map((q) => q.id).toSorted(),
      groups: after.groups.map((g) => g.key),
      progress: after.progress,
    }).toStrictEqual({
      rules: [['Merchant is "SAMPLE MART" -> Groceries', 2]],
      stamped: [result.rule.id, result.rule.id],
      answered: members.map((m) => m.id).toSorted(),
      groups: [CAFE],
      progress: { taught: 1, total: 2 },
    });
  });

  it('answers with one of the representative’s options', async () => {
    const { user } = await setup('grp-option');
    await importRows(user, NOVEMBER);
    const [, cafe] = await groupsOf(user);
    const eating = await category(user, 'Eating out');
    const optionId = optionFor(cafe, eating.categoryId);
    const result = await asUser(
      user,
      async (ctx) => answerGroup(ctx, { groupKey: CAFE, answer: { optionId } }),
      {
        now: NOW,
      },
    );
    expect([result.rule.summary, result.resolvedQuestionIds.length]).toStrictEqual([
      'Merchant is "SAMPLE CAFE" -> Eating out',
      3,
    ]);
  });

  it('files payments outside the group that the new rule matches, too', async () => {
    const { user } = await setup('grp-outside');
    await importRows(user, [
      ...NOVEMBER,
      { date: '2026-11-28', desc: 'PURCHASE SAMPLE MART', amount: -20_000 },
    ]);
    // The third SAMPLE MART asks another question (another kind): a single, not a member.
    await asUser(
      user,
      async (ctx) =>
        ctx.tx`update nett.questions set kind = 'transfer_or_spend' where transaction_id = (
          select id from nett.transactions where description = 'PURCHASE SAMPLE MART' and purchase_date = '2026-11-28')`,
    );
    const before = await queueOf(user);
    const groceries = await category(user, 'Groceries');
    const result = await asUser(
      user,
      async (ctx) => answerGroup(ctx, { groupKey: MART, answer: { custom: groceries } }),
      { now: NOW },
    );
    expect({
      count: before.groups.find((g) => g.key === MART)?.count,
      resolved: result.resolvedQuestionIds.length,
      filed: result.transactionIds.length,
      autoResolved: await countOf(user, 'auto_resolved'),
    }).toStrictEqual({ count: 2, resolved: 3, filed: 3, autoResolved: 1 });
  });

  it('undo of a group rule sends every member back to review, the representative included', async () => {
    const { user } = await setup('grp-undo');
    await importRows(user, NOVEMBER);
    const eating = await category(user, 'Eating out');
    const answered = await asUser(
      user,
      async (ctx) => answerGroup(ctx, { groupKey: CAFE, answer: { custom: eating } }),
      { now: NOW },
    );
    const undone = await asUser(user, async (ctx) => undoRule(ctx, answered.rule.id), { now: NOW });
    const after = await queueOf(user);
    const cafe = after.groups.find((g) => g.key === CAFE);
    const lines = await Promise.all(answered.transactionIds.map(async (id) => linesOf(user, id)));
    expect({
      reverted: undone.revertedTransactionIds.toSorted(),
      filedTo: lines.map(([, filed]) => filed?.[0]),
      regrouped: cafe?.count,
      // An undone group is not taught: it is open again.
      progress: after.progress,
    }).toStrictEqual({
      reverted: answered.transactionIds.toSorted(),
      filedTo: ['Uncategorised', 'Uncategorised', 'Uncategorised'],
      regrouped: 3,
      progress: { taught: 0, total: 2 },
    });
  });

  it('refuses what cannot become a rule, a lone question and unknown keys, changing nothing', async () => {
    const { user } = await setup('grp-refuse');
    await importRows(user, NOVEMBER);
    const groceries = await category(user, 'Groceries');
    const attempt = async (groupKey: string, answer: Parameters<typeof answerGroup>[1]['answer']) =>
      outcome(asUser(user, async (ctx) => answerGroup(ctx, { groupKey, answer }), { now: NOW }));
    const before = await keysOf(user);
    expect([
      await attempt(MART, { custom: { type: 'void', reason: 'duplicate' } }),
      await attempt(MART, { custom: groceries, saveAsRule: false }),
      await attempt(MART, { optionId: 'no-such-option' }),
      await attempt('m:debit:SAMPLE BOOKS', { custom: groceries }),
      await attempt('m:debit:NOTHING HERE', { custom: groceries }),
      await attempt(`${MART}#categorize#USD`, { custom: groceries }),
      await attempt('not a key', { custom: groceries }),
    ]).toStrictEqual([
      'invalid_input',
      'invalid_input',
      'invalid_input',
      'invalid_input',
      'not_found',
      'not_found',
      'invalid_input',
    ]);
    await expect(keysOf(user)).resolves.toStrictEqual(before);
    await expect(rulesOf(user)).resolves.toStrictEqual([]);
  });

  it('is atomic: a member that cannot take the answer rolls the whole group back', async () => {
    const { user } = await setup('grp-atomic');
    const other = await createBank(user, {
      name: 'Test current',
      aliases: [{ kind: 'account_number', value: OTHER_ACCOUNT }],
    });
    await importRows(user, [shop('2026-11-04'), shop('2026-11-06')]);
    await importRows(user, [shop('2026-11-08')], { account: OTHER_ACCOUNT });
    const before = await keysOf(user);
    // "Moved to Test current" cannot be true of the payment made from Test current itself.
    await expect(
      asUser(
        user,
        async (ctx) =>
          answerGroup(ctx, {
            groupKey: 'm:debit:SAMPLE SHOP',
            answer: { custom: { type: 'transfer', toAccountId: other } },
          }),
        { now: NOW },
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    const txns = await transactionsOf(user);
    expect({
      open: await keysOf(user),
      rules: await rulesOf(user),
      stamped: txns.filter((t) => t.rule_id !== null),
    }).toStrictEqual({ open: before, rules: [], stamped: [] });
  });

  it('keeps a transfer rule to its currency: the same merchant in dollars stays open, and still imports', async () => {
    const { user } = await setup('grp-currency');
    const current = await createBank(user, {
      name: 'Test current',
      aliases: [{ kind: 'account_number', value: OTHER_ACCOUNT }],
    });
    await createBank(user, {
      name: 'Test dollars',
      currency: 'USD',
      aliases: [{ kind: 'account_number', value: DOLLAR_ACCOUNT }],
    });
    const dollars = { account: DOLLAR_ACCOUNT, currency: 'USD' };
    await importRows(user, [topUp('2026-11-03', -50_000), topUp('2026-11-04', -50_000)]);
    await importRows(user, [topUp('2026-11-05', -1000)], dollars);
    // "Moved to Test current" files the rupee payments; it cannot move dollars into a rupee account.
    const answered = await outcome(
      asUser(
        user,
        async (ctx) =>
          answerGroup(ctx, {
            groupKey: 'm:debit:SAMPLE TOPUP',
            answer: { custom: { type: 'transfer', toAccountId: current } },
          }),
        { now: NOW },
      ),
    );
    // The next dollar statement names the merchant again: it imports and asks.
    const later = await outcome(
      importRows(user, [topUp('2026-12-01', -2000)], {
        ...dollars,
        opening: OPENING - 1000,
        period: ['2026-12-01', '2026-12-01'],
      }),
    );
    const open = await asUser(user, async (ctx) => [
      ...(await ctx.tx<{ currency: string }[]>`
        select trim(q.currency) as currency from nett.questions q
        join nett.transactions t on t.id = q.transaction_id
        where q.status = 'open' and t.description = 'PURCHASE SAMPLE TOPUP'`),
    ]);
    expect({ answered, later, open: open.map((q) => q.currency) }).toStrictEqual({
      answered: 'ok',
      later: 'ok',
      open: ['USD', 'USD'],
    });
  });

  it('regroups a question when the statement names the payee an SMS did not', async () => {
    const { user, bank } = await setup('grp-confirm');
    await asUser(
      user,
      async (ctx) =>
        ingestSms(ctx, {
          text: sms({
            type: 'transfer',
            acct: '0001',
            amount: '15000.00',
            ccy: 'LKR',
            at: '2026-11-03T09:00:00+05:30',
          }),
          sender: 'TESTBANK',
          receivedAt: '2026-11-03T09:00:05+05:30',
          via: 'test',
        }),
      { now: NOW },
    );
    const smsOnly = await keysOf(user);
    await importRows(user, [{ date: '2026-11-03', desc: 'TRANSFER K PERERA', amount: -1_500_000 }]);
    // The SMS names only "Funds transfer": no group (a rule from it would file every transfer).
    expect([smsOnly, await keysOf(user)]).toStrictEqual([
      [['Funds transfer', null]],
      [['Funds transfer', `d:debit:${bank}:TRANSFER K PERERA`]],
    ]);
  });

  it('counts progress over the current backlog only', async () => {
    const { user } = await setup('grp-progress');
    const october: FileRow[] = [
      { date: '2026-10-03', desc: 'PURCHASE SAMPLE CAFE', amount: -10_000 },
      { date: '2026-10-04', desc: 'PURCHASE SAMPLE CAFE', amount: -10_000 },
    ];
    await importRows(user, october, { period: ['2026-10-01', '2026-10-31'] });
    const eating = await category(user, 'Eating out');
    await asUser(user, async (ctx) => answerGroup(ctx, { groupKey: CAFE, answer: { custom: eating } }), {
      now: NOW,
    });
    const cleared = await queueOf(user);
    const later: FileRow[] = [
      { date: '2026-11-03', desc: 'PURCHASE SAMPLE BOOKS', amount: -10_000 },
      { date: '2026-11-04', desc: 'PURCHASE SAMPLE BOOKS', amount: -10_000 },
      { date: '2026-11-05', desc: 'PURCHASE SAMPLE TOYS', amount: -10_000 },
      { date: '2026-11-06', desc: 'PURCHASE SAMPLE TOYS', amount: -10_000 },
    ];
    await importRows(user, later, { opening: OPENING - 20_000 });
    const fresh = await queueOf(user);
    const groceries = await category(user, 'Groceries');
    await asUser(
      user,
      async (ctx) => answerGroup(ctx, { groupKey: 'm:debit:SAMPLE BOOKS', answer: { custom: groceries } }),
      { now: NOW },
    );
    const taught = await queueOf(user);
    expect([cleared.progress, fresh.progress, taught.progress]).toStrictEqual([
      null,
      { taught: 0, total: 2 },
      { taught: 1, total: 2 },
    ]);
  });

  it('keeps another owner’s groups out of sight', async () => {
    const { user: a } = await setup('grp-own-a');
    const { user: b } = await setup('grp-own-b');
    await importRows(a, NOVEMBER);
    const groceries = await category(b, 'Groceries');
    const queue = await queueOf(b);
    const attempt = await outcome(
      asUser(b, async (ctx) => answerGroup(ctx, { groupKey: MART, answer: { custom: groceries } }), {
        now: NOW,
      }),
    );
    const own = await groupsOf(a);
    expect([queue, attempt, own.length]).toStrictEqual([
      { groups: [], singles: [], progress: null },
      'not_found',
      2,
    ]);
  });
});
