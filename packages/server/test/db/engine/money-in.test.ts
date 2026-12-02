/**
 * Money in nobody could file (§6.1): the question's best guess, "Sold something (not income)" and
 * what answering it books (an asset sale: Asset sales, kind asset_sale, never income, never a rule).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addTransaction, editTransaction } from '../../../src/entries.ts';
import { importStatement } from '../../../src/imports.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { setPlan } from '../../../src/planning.ts';
import { answerQuestion, getQuestion } from '../../../src/review.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, linesOf, NOW, placeId, questionsOf, roleId, transactionsOf } from './helpers.ts';
import { sms, statementFile, testBank } from './testbank.ts';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });

interface Workspace {
  user: TestUser;
  bank: string;
  salary: string;
}

/** A bank account and a salary income source; `expectedMinor` null when the user never said. */
async function workspace(users: TestUser[], label: string, expectedMinor: number | null): Promise<Workspace> {
  const user = await createTestUser(label);
  users.push(user);
  const bank = await createBank(user, {
    name: 'Test savings',
    aliases: [
      { kind: 'account_number', value: '8000000001' },
      { kind: 'account_suffix', value: '0001' },
    ],
  });
  const salary = await asUser(user, async (ctx) => {
    await setPlan(ctx, {
      section: 'income',
      name: 'Sample Employer salary',
      isSalary: true,
      payerPattern: 'SAMPLE EMPLOYER',
      expectedMinor,
      expectedDay: 25,
    });
    return placeId(ctx, 'Sample Employer salary');
  });
  return { user, bank, salary };
}

/** The one open question (throws when there is none or several). */
async function onlyQuestion(user: TestUser): Promise<string> {
  const open = await questionsOf(user);
  const [question] = open;
  if (open.length !== 1 || !question) throw new Error(`expected one open question, got ${open.length}`);
  return question.id;
}

/** One statement row of money in, imported after the month closed; returns its question. */
async function creditRow(ws: Workspace, desc: string, amount: number): Promise<string> {
  const bytes = statementFile({
    account: '8000000001',
    opening: 1_000_000,
    period: ['2026-11-01', '2026-11-30'],
    rows: [{ date: '2026-11-03', desc, amount }],
  });
  await asUser(
    ws.user,
    async (ctx) => importStatement(ctx, { fileName: 'nov.txt', bytes, mimeType: 'text/plain', via: 'test' }),
    { now: NOW },
  );
  return onlyQuestion(ws.user);
}

/** An SMS on account ...0001; returns the transaction it created. */
async function smsOn(ws: Workspace, fields: Record<string, string>): Promise<string> {
  const at = fields.at ?? '2026-11-20T10:00:00+05:30';
  const result = await asUser(ws.user, async (ctx) =>
    ingestSms(ctx, {
      text: sms({ acct: '0001', ccy: 'LKR', at, ...fields }),
      sender: 'TESTBANK',
      receivedAt: at,
      via: 'test',
    }),
  );
  const id = result.detail?.transactionId;
  if (id === undefined || id === null) throw new Error('no transaction');
  return id;
}

async function answer(
  user: TestUser,
  questionId: string,
  given: Parameters<typeof answerQuestion>[1]['answer'],
): Promise<{ rule: unknown; transactionId: string }> {
  const result = await asUser(user, async (ctx) => answerQuestion(ctx, { questionId, answer: given }));
  if (result.transactionId === null) throw new Error('the answer touched no transaction');
  return { rule: result.rule, transactionId: result.transactionId };
}

async function bestGuessAbout(user: TestUser, transactionId: string): Promise<string | undefined> {
  const open = await questionsOf(user);
  const question = open.find((q) => q.transaction_id === transactionId);
  if (!question) throw new Error('no question about the transaction');
  const card = await asUser(user, async (ctx) => getQuestion(ctx, question.id));
  return card.options.find((o) => o.id === card.bestOptionId)?.label;
}

async function kindOf(user: TestUser, transactionId: string): Promise<string | undefined> {
  const txns = await transactionsOf(user);
  return txns.find((t) => t.id === transactionId)?.kind;
}

async function counts(user: TestUser): Promise<{ rules: number; cycles: number }> {
  const [row] = await asUser(
    user,
    async (ctx) => ctx.tx<{ rules: number; cycles: number }[]>`
      select (select count(*) from nett.rules)::int as rules, (select count(*) from nett.pay_cycles)::int as cycles`,
  );
  if (!row) throw new Error('no counts');
  return { rules: row.rules, cycles: row.cycles };
}

describe('money in nobody could file', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  it('asks about a car sale with "Sold something" as the one-tap default, which books an asset sale', async () => {
    const ws = await workspace(users, 'in-sale', 25_000_000);
    const questionId = await creditRow(ws, 'SAMPLE AUTO TRADERS', 185_000_000);
    const card = await asUser(ws.user, async (ctx) => getQuestion(ctx, questionId));
    const answered = await answer(ws.user, questionId, { optionId: card.bestOptionId });
    expect({
      firstTwo: card.options.slice(0, 2).map((o) => o.label),
      rule: answered.rule,
      kind: await kindOf(ws.user, answered.transactionId),
      lines: await linesOf(ws.user, answered.transactionId),
      counts: await counts(ws.user),
    }).toStrictEqual({
      firstTwo: ['Sold something (not income)', 'Other income'],
      rule: null,
      kind: 'asset_sale',
      lines: [
        ['Test savings', 185_000_000],
        ['Asset sales', -185_000_000],
      ],
      counts: { rules: 0, cycles: 0 },
    });
  });

  it('never saves a custom sale as a rule', async () => {
    const ws = await workspace(users, 'in-custom', 25_000_000);
    const questionId = await creditRow(ws, 'SAMPLE TRADERS', 2_500_000);
    const answered = await answer(ws.user, questionId, { custom: { type: 'asset_sale' }, saveAsRule: true });
    expect({
      rule: answered.rule,
      kind: await kindOf(ws.user, answered.transactionId),
      counts: await counts(ws.user),
    }).toStrictEqual({ rule: null, kind: 'asset_sale', counts: { rules: 0, cycles: 0 } });
  });

  it('becomes income again when re-filed as income (the sale kind is not sticky)', async () => {
    const ws = await workspace(users, 'in-refile', 25_000_000);
    const questionId = await creditRow(ws, 'SAMPLE TRADERS', 2_500_000);
    const { transactionId } = await answer(ws.user, questionId, { custom: { type: 'asset_sale' } });
    const otherIncome = await asUser(ws.user, async (ctx) => roleId(ctx, 'other_income'));
    await asUser(ws.user, async (ctx) =>
      editTransaction(ctx, { transactionId, classify: { type: 'income', incomeAccountId: otherIncome } }),
    );
    expect({
      kind: await kindOf(ws.user, transactionId),
      lines: await linesOf(ws.user, transactionId),
    }).toStrictEqual({
      kind: 'income',
      lines: [
        ['Test savings', 2_500_000],
        ['Other income', -2_500_000],
      ],
    });
  });

  it('refuses a sale for money out and leaves the question open', async () => {
    const ws = await workspace(users, 'in-out', 25_000_000);
    const transactionId = await smsOn(ws, { type: 'transfer', amount: '2,500.00' });
    const questionId = await onlyQuestion(ws.user);
    await expect(answer(ws.user, questionId, { custom: { type: 'asset_sale' } })).rejects.toThrow(
      'only money in can be a sale',
    );
    const open = await questionsOf(ws.user);
    expect({
      open: open.map((q) => q.transaction_id),
      lines: await linesOf(ws.user, transactionId),
    }).toStrictEqual({
      open: [transactionId],
      lines: [
        ['Test savings', -250_000],
        ['Unidentified money', 250_000],
      ],
    });
  });

  it('measures one-off credits against the largest salary seen when none is expected', async () => {
    const ws = await workspace(users, 'in-seen', null);
    await asUser(
      ws.user,
      async (ctx) =>
        addTransaction(ctx, {
          amount: LKR(10_000_000),
          direction: 'in',
          description: 'SAMPLE EMPLOYER SALARY',
          date: '2026-10-25',
          accountId: ws.bank,
          incomeAccountId: ws.salary,
        }),
      { now: new Date('2026-10-25T10:00:00+05:30') },
    );
    const triple = await smsOn(ws, { type: 'credit', amount: '300,000.00', at: '2026-11-03T10:00:00+05:30' });
    const under = await smsOn(ws, { type: 'credit', amount: '299,999.99', at: '2026-11-04T10:00:00+05:30' });
    await expect(
      Promise.all([bestGuessAbout(ws.user, triple), bestGuessAbout(ws.user, under)]),
    ).resolves.toStrictEqual(['Sold something (not income)', 'Other income']);
  });
});
