/** Questions, answers and rules against Postgres (ARCHITECTURE.md §6). Each test owns its user. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ingestSms } from '../../../src/ingest.ts';
import { importStatement } from '../../../src/imports.ts';
import {
  addRule,
  answerQuestion,
  dismissQuestion,
  getQuestion,
  listOpenQuestions,
  listRules,
  raiseCashCheck,
  raiseQuestion,
  runReviewSweep,
  undoRule,
} from '../../../src/review.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, linesOf, NOW, placeId, questionsOf, transactionsOf } from './helpers.ts';
import { sms, statementFile, testBank } from './testbank.ts';
import type { QuestionOption } from '@nett/core/types.ts';

const ACCOUNT = '8000000001';

async function importRows(
  user: TestUser,
  opening: number,
  period: [string, string],
  rows: { date: string; desc: string; amount: number }[],
) {
  const bytes = statementFile({ account: ACCOUNT, opening, period, rows });
  return asUser(
    user,
    async (ctx) =>
      importStatement(ctx, { fileName: `${period[0]}.txt`, bytes, mimeType: 'text/plain', via: 'test' }),
    { now: NOW },
  );
}

async function send(user: TestUser, text: string, receivedAt: string) {
  return asUser(user, async (ctx) => ingestSms(ctx, { text, sender: 'TESTBANK', receivedAt, via: 'test' }), {
    now: NOW,
  });
}

function voidOptionFor(
  options: readonly QuestionOption[],
  transactionId: string | undefined,
): QuestionOption {
  const option = options.find(
    (o) => o.action.type === 'void_transaction' && o.action.transactionId === transactionId,
  );
  if (!option) throw new Error('no void option for that transaction');
  return option;
}

describe('review', () => {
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

  /** J3: November's K PERERA answered as Rent (saved as a rule), then December imported. */
  async function j3(label: string) {
    const { user } = await setup(label);
    await importRows(
      user,
      10_000_000,
      ['2026-11-01', '2026-11-30'],
      [{ date: '2026-11-03', desc: 'TRANSFER K PERERA', amount: -1_500_000 }],
    );
    const [question] = await asUser(user, async (ctx) => listOpenQuestions(ctx));
    const rent = await asUser(user, async (ctx) => placeId(ctx, 'Rent'));
    const answered = await asUser(user, async (ctx) =>
      answerQuestion(ctx, {
        questionId: question!.id,
        answer: { custom: { type: 'categorize', categoryId: rent }, saveAsRule: true },
      }),
    );
    const dec = await importRows(
      user,
      8_500_000,
      ['2026-12-01', '2026-12-31'],
      [{ date: '2026-12-03', desc: 'TRANSFER K PERERA 0712', amount: -1_500_000 }],
    );
    const all = await transactionsOf(user);
    const decTxn = all.find((t) => t.description.endsWith('0712'));
    return { user, question: question!, answered, dec, decTxn: decTxn!, ruleId: answered.rule!.id };
  }

  it('asks about K PERERA and files it as Rent, saved as a rule (J3)', async () => {
    const { user, question, answered } = await j3('rev-j3-answer');
    expect(question).toMatchObject({
      kind: 'transfer_or_spend',
      prompt: 'Rs 15,000.00 to K PERERA on 3 Nov. What was it?',
    });
    expect(answered.rule?.summary).toBe('Description contains "TRANSFER K PERERA" on Test savings -> Rent');
    await expect(linesOf(user, answered.transactionId!)).resolves.toStrictEqual([
      ['Test savings', -1_500_000],
      ['Rent', 1_500_000],
    ]);
  });

  it('files the next K PERERA by the rule when December is imported (J3)', async () => {
    const { user, dec, decTxn, ruleId } = await j3('rev-j3-dec');
    expect(dec.summary).toMatchObject({ created: 1, questionsRaised: 0 });
    expect(decTxn).toMatchObject({ rule_id: ruleId });
    await expect(linesOf(user, decTxn.id)).resolves.toStrictEqual([
      ['Test savings', -1_500_000],
      ['Rent', 1_500_000],
    ]);
  });

  it('undoing the rule sends December back to review with a fresh question, once (J3)', async () => {
    const { user, decTxn, ruleId } = await j3('rev-j3-undo');
    const undone = await asUser(user, async (ctx) => undoRule(ctx, ruleId));
    expect(undone.revertedTransactionIds).toStrictEqual([decTxn.id]);
    await expect(linesOf(user, decTxn.id)).resolves.toStrictEqual([
      ['Test savings', -1_500_000],
      ['Unidentified money', 1_500_000],
    ]);
    const open = await questionsOf(user);
    expect(open.map((q) => [q.kind, q.transaction_id])).toStrictEqual([['transfer_or_spend', decTxn.id]]);
    await expect(asUser(user, async (ctx) => undoRule(ctx, ruleId))).resolves.toStrictEqual({
      ruleId,
      revertedTransactionIds: [],
    });
  });

  it('applies a new rule to other open questions that match (auto_resolved)', async () => {
    const { user } = await setup('rev-auto');
    await send(
      user,
      sms({
        type: 'purchase',
        card: '1234',
        amount: '850.00',
        ccy: 'LKR',
        merchant: 'SAMPLE CAFE',
        at: '2026-11-17T10:00:00+05:30',
      }),
      '2026-11-17T10:00:10+05:30',
    );
    await send(
      user,
      sms({
        type: 'purchase',
        card: '1234',
        amount: '920.00',
        ccy: 'LKR',
        merchant: 'SAMPLE CAFE',
        at: '2026-11-18T10:00:00+05:30',
      }),
      '2026-11-18T10:00:10+05:30',
    );
    const [first, second] = await questionsOf(user);
    const eating = await asUser(user, async (ctx) => placeId(ctx, 'Eating out'));
    const result = await asUser(user, async (ctx) =>
      answerQuestion(ctx, {
        questionId: first!.id,
        answer: { custom: { type: 'categorize', categoryId: eating } },
      }),
    );
    expect(result).toMatchObject({
      autoResolvedQuestionIds: [second!.id],
      rule: { summary: 'Merchant is "SAMPLE CAFE" -> Eating out' },
    });
    await expect(linesOf(user, second!.transaction_id!)).resolves.toStrictEqual([
      ['Test savings', -92_000],
      ['Eating out', 92_000],
    ]);
    await expect(questionsOf(user, 'auto_resolved')).resolves.toHaveLength(1);
  });

  it('does not save a rule when asked not to, and refuses a second answer', async () => {
    const { user } = await setup('rev-norule');
    await send(
      user,
      sms({
        type: 'purchase',
        card: '1234',
        amount: '850.00',
        ccy: 'LKR',
        merchant: 'SAMPLE CAFE',
        at: '2026-11-17T10:00:00+05:30',
      }),
      '2026-11-17T10:00:10+05:30',
    );
    const [q] = await questionsOf(user);
    const card = await asUser(user, async (ctx) => getQuestion(ctx, q!.id));
    const pick = card.options[0]!;
    const result = await asUser(user, async (ctx) =>
      answerQuestion(ctx, { questionId: q!.id, answer: { optionId: pick.id, saveAsRule: false } }),
    );
    expect(result.rule).toBeNull();
    await expect(asUser(user, async (ctx) => listRules(ctx))).resolves.toHaveLength(0);
    await expect(
      asUser(user, async (ctx) => answerQuestion(ctx, { questionId: q!.id, answer: { optionId: pick.id } })),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('voids a never-posted estimate when the user says it was cancelled', async () => {
    const { user } = await setup('rev-never');
    await send(
      user,
      sms({
        type: 'purchase',
        card: '1234',
        amount: '850.00',
        ccy: 'LKR',
        merchant: 'SAMPLE CAFE',
        at: '2026-11-05T10:00:00+05:30',
      }),
      '2026-11-05T10:00:10+05:30',
    );
    await importRows(
      user,
      1_000_000,
      ['2026-11-01', '2026-11-30'],
      [{ date: '2026-11-20', desc: 'INTEREST', amount: 100 }],
    );
    const pending = await questionsOf(user);
    const never = pending.find((q) => q.kind === 'never_posted');
    const card = await asUser(user, async (ctx) => getQuestion(ctx, never!.id));
    const cancelled = card.options.find((o) => o.label === 'It was cancelled')!;
    await asUser(user, async (ctx) =>
      answerQuestion(ctx, { questionId: never!.id, answer: { optionId: cancelled.id } }),
    );
    const all = await transactionsOf(user);
    const txn = all.find((t) => t.kind === 'purchase');
    expect(txn).toMatchObject({ state: 'void' });
    await expect(questionsOf(user)).resolves.toHaveLength(0);
  });

  it('voids the candidate a cancel_ambiguous answer picks', async () => {
    const { user } = await setup('rev-cancel');
    const a = await send(
      user,
      sms({
        type: 'purchase',
        card: '1234',
        amount: '1,250.00',
        ccy: 'LKR',
        merchant: 'SAMPLE FOOD DELIVERY',
        at: '2026-11-28T12:00:00+05:30',
      }),
      '2026-11-28T12:00:10+05:30',
    );
    await send(
      user,
      sms({
        type: 'purchase',
        card: '1234',
        amount: '900.00',
        ccy: 'LKR',
        merchant: 'SAMPLE FOOD DELIVERY',
        at: '2026-11-28T12:30:00+05:30',
      }),
      '2026-11-28T12:30:10+05:30',
    );
    await send(
      user,
      sms({ type: 'cancelled', card: '1234', merchant: 'SAMPLE FOOD DELIVERY' }),
      '2026-11-28T13:00:00+05:30',
    );
    const pending = await questionsOf(user);
    const ambiguous = pending.find((q) => q.kind === 'cancel_ambiguous');
    const card = await asUser(user, async (ctx) => getQuestion(ctx, ambiguous!.id));
    const pick = voidOptionFor(card.options, a.detail?.transactionId);
    await asUser(user, async (ctx) =>
      answerQuestion(ctx, { questionId: ambiguous!.id, answer: { optionId: pick.id } }),
    );
    const all = await transactionsOf(user);
    const voided = all.filter((t) => t.state === 'void').map((t) => t.id);
    expect(voided).toStrictEqual([a.detail?.transactionId]);
  });

  it('routes an unknown card when answered and reprocesses the waiting SMS', async () => {
    const { user, bank } = await setup('rev-route');
    await send(
      user,
      sms({
        type: 'purchase',
        card: '5555',
        amount: '100.00',
        ccy: 'LKR',
        merchant: 'SAMPLE SHOP',
        at: '2026-11-17T10:00:00+05:30',
      }),
      '2026-11-17T10:00:10+05:30',
    );
    const [route] = await questionsOf(user);
    const card = await asUser(user, async (ctx) => getQuestion(ctx, route!.id));
    const pick = card.options.find((o) => o.action.type === 'route_account')!;
    expect(pick.action).toStrictEqual({ type: 'route_account', accountId: bank });
    await asUser(user, async (ctx) =>
      answerQuestion(ctx, { questionId: route!.id, answer: { optionId: pick.id } }),
    );
    const [txn] = await transactionsOf(user);
    await expect(linesOf(user, txn!.id)).resolves.toStrictEqual([
      ['Test savings', -10_000],
      ['Uncategorised', 10_000],
    ]);
  });

  it('learns a folded-fee pattern and re-applies it to earlier withdrawals', async () => {
    const { user } = await setup('rev-fee');
    await createBank(user, { name: 'Fee bank', aliases: [{ kind: 'account_suffix', value: '0001' }] });
    await send(
      user,
      sms({
        type: 'atm',
        acct: '0001',
        amount: '5,045.00',
        ccy: 'LKR',
        folded: 'yes',
        at: '2026-11-26T10:00:00+05:30',
      }),
      '2026-11-26T10:00:10+05:30',
    );
    const [fee] = await questionsOf(user);
    expect(fee).toMatchObject({ kind: 'fee_pattern' });
    const card = await asUser(user, async (ctx) => getQuestion(ctx, fee!.id));
    await asUser(user, async (ctx) =>
      answerQuestion(ctx, { questionId: fee!.id, answer: { optionId: card.options[0]!.id } }),
    );
    const [txn] = await transactionsOf(user);
    await expect(linesOf(user, txn!.id)).resolves.toStrictEqual([
      ['Fee bank', -504_500],
      ['Cash', 500_000],
      ['Bank fees', 4500],
    ]);
  });

  it('adds a rule that files existing uncategorised transactions, and lists it with a summary', async () => {
    const { user, bank } = await setup('rev-addrule');
    await send(
      user,
      sms({
        type: 'purchase',
        card: '1234',
        amount: '850.00',
        ccy: 'LKR',
        merchant: 'SAMPLE CAFE',
        at: '2026-11-17T10:00:00+05:30',
      }),
      '2026-11-17T10:00:10+05:30',
    );
    const eating = await asUser(user, async (ctx) => placeId(ctx, 'Eating out'));
    const view = await asUser(user, async (ctx) =>
      addRule(ctx, {
        accountId: bank,
        matchField: 'merchant',
        matchOp: 'equals',
        pattern: 'sample cafe',
        action: { type: 'categorize', categoryId: eating },
      }),
    );
    expect(view).toMatchObject({
      summary: 'Merchant is "SAMPLE CAFE" on Test savings -> Eating out',
      hitCount: 1,
      active: true,
      createdVia: 'manual',
    });
    await expect(questionsOf(user)).resolves.toHaveLength(0);
    await expect(asUser(user, async (ctx) => listRules(ctx))).resolves.toMatchObject([{ id: view.id }]);
  });

  it('records a cash count from the weekly question, and the question is idempotent per week', async () => {
    const { user } = await setup('rev-cash');
    const first = await asUser(user, async (ctx) => raiseCashCheck(ctx), { now: NOW });
    const again = await asUser(user, async (ctx) => raiseCashCheck(ctx), { now: NOW });
    expect(again).toBe(first);
    await asUser(user, async (ctx) =>
      answerQuestion(ctx, { questionId: first!, answer: { optionId: 'a', cashCountedMinor: 0 } }),
    );
    await expect(asUser(user, async (ctx) => raiseCashCheck(ctx), { now: NOW })).resolves.toBeNull();
  });

  it('dedupes raised questions and lets the user dismiss one', async () => {
    const { user } = await setup('rev-raise');
    const draft = {
      kind: 'categorize' as const,
      prompt: 'Rs 1.00 somewhere. What was it?',
      options: [
        { id: 'other', label: 'Something else', action: { type: 'something_else' as const }, rulable: false },
      ],
      bestOptionId: 'other',
      urgent: true,
      dedupeKey: 'test:dedupe',
    };
    const id = String(await asUser(user, async (ctx) => raiseQuestion(ctx, draft)));
    await expect(asUser(user, async (ctx) => raiseQuestion(ctx, draft))).resolves.toBe(id);
    await asUser(user, async (ctx) => dismissQuestion(ctx, id));
    await expect(asUser(user, async (ctx) => dismissQuestion(ctx, id))).resolves.toBeUndefined();
    await expect(
      asUser(user, async (ctx) => answerQuestion(ctx, { questionId: id, answer: { optionId: 'other' } })),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('sweeps estimates older than the verified checkpoint into review', async () => {
    const { user } = await setup('rev-sweep');
    await importRows(
      user,
      1_000_000,
      ['2026-11-01', '2026-11-30'],
      [{ date: '2026-11-20', desc: 'INTEREST', amount: 100 }],
    );
    await send(
      user,
      sms({
        type: 'purchase',
        card: '1234',
        amount: '850.00',
        ccy: 'LKR',
        merchant: 'LATE SMS SHOP',
        at: '2026-11-10T10:00:00+05:30',
      }),
      '2026-11-29T10:00:10+05:30',
    );
    await expect(asUser(user, async (ctx) => runReviewSweep(ctx), { now: NOW })).resolves.toStrictEqual({
      flagged: 1,
    });
    await expect(asUser(user, async (ctx) => runReviewSweep(ctx), { now: NOW })).resolves.toStrictEqual({
      flagged: 0,
    });
  });

  it('never lets another user read or act on a question or rule', async () => {
    const { user } = await setup('rev-iso-a');
    const { user: other } = await setup('rev-iso-b');
    await send(
      user,
      sms({
        type: 'purchase',
        card: '1234',
        amount: '850.00',
        ccy: 'LKR',
        merchant: 'SAMPLE CAFE',
        at: '2026-11-17T10:00:00+05:30',
      }),
      '2026-11-17T10:00:10+05:30',
    );
    const [q] = await questionsOf(user);
    await expect(asUser(other, async (ctx) => getQuestion(ctx, q!.id))).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(
      asUser(other, async (ctx) => answerQuestion(ctx, { questionId: q!.id, answer: { optionId: 'a' } })),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(asUser(other, async (ctx) => dismissQuestion(ctx, q!.id))).rejects.toMatchObject({
      code: 'not_found',
    });
    const eating = await asUser(user, async (ctx) => placeId(ctx, 'Eating out'));
    const view = await asUser(user, async (ctx) =>
      addRule(ctx, {
        matchField: 'merchant',
        matchOp: 'equals',
        pattern: 'X SHOP',
        action: { type: 'categorize', categoryId: eating },
      }),
    );
    await expect(asUser(other, async (ctx) => undoRule(ctx, view.id))).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(
      asUser(other, async (ctx) =>
        addRule(ctx, {
          matchField: 'merchant',
          matchOp: 'equals',
          pattern: 'Y SHOP',
          action: { type: 'categorize', categoryId: eating },
        }),
      ),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});
