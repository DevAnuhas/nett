/** Who settles whom (§5.5, D-025): only a payee alias on a statement row settles a person automatically. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { settlePerson } from '../../../src/entries.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { importStatement } from '../../../src/imports.ts';
import { getQuestion } from '../../../src/review.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { balanceOf, createBank, createPlace, linesOf, NOW, questionsOf } from './helpers.ts';
import { sms, statementFile, testBank } from './testbank.ts';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });
const CREDIT = sms({
  type: 'credit',
  acct: '0001',
  amount: '1,000.00',
  ccy: 'LKR',
  at: '2026-11-20T18:15:00+05:30',
});

async function receive(user: TestUser) {
  return asUser(
    user,
    async (ctx) =>
      ingestSms(ctx, {
        text: CREDIT,
        sender: 'TESTBANK',
        receivedAt: '2026-11-20T18:15:30+05:30',
        via: 'test',
      }),
    { now: NOW },
  );
}

async function statementNaming(user: TestUser, desc: string, amount: number) {
  const bytes = statementFile({
    account: '8000000001',
    opening: 1_000_000,
    period: ['2026-11-01', '2026-11-30'],
    rows: [{ date: '2026-11-21', desc, amount }],
  });
  return asUser(
    user,
    async (ctx) => importStatement(ctx, { fileName: 'nov.txt', bytes, mimeType: 'text/plain', via: 'test' }),
    { now: NOW },
  );
}

describe('people settle only by payee alias (D-025)', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  async function setup(label: string) {
    const user = await createTestUser(label);
    users.push(user);
    const bank = await createBank(user, {
      name: 'Test savings',
      aliases: [
        { kind: 'account_number', value: '8000000001' },
        { kind: 'account_suffix', value: '0001' },
      ],
    });
    const ama = await createPlace(user, 'person', 'Ama Perera', [
      { kind: 'payee_pattern', value: 'AMA PERERA' },
    ]);
    const nimal = await createPlace(user, 'person', 'Nimal Fernando', [
      { kind: 'payee_pattern', value: 'NIMAL FERNANDO' },
    ]);
    // Both owe exactly Rs 1,000.00: they lent nothing, I paid for them.
    await asUser(user, async (ctx) =>
      settlePerson(ctx, { personId: ama, amount: LKR(100_000), direction: 'i_paid_them', accountId: bank }),
    );
    await asUser(user, async (ctx) =>
      settlePerson(ctx, { personId: nimal, amount: LKR(100_000), direction: 'i_paid_them', accountId: bank }),
    );
    return { user, ama, nimal };
  }

  it('asks about an SMS credit of exactly what people owe, offering them first, and settles nobody', async () => {
    const { user, ama, nimal } = await setup('ppl-ask');
    const received = await receive(user);
    const [question] = await questionsOf(user);
    const card = await asUser(user, async (ctx) => getQuestion(ctx, question!.id));
    const [a, n] = await Promise.all([balanceOf(user, ama), balanceOf(user, nimal)]);
    expect({
      kind: card.kind,
      firstTwo: card.options.slice(0, 2).map((o) => o.label),
      balances: [a.balance, n.balance],
      lines: await linesOf(user, received.detail!.transactionId!),
    }).toStrictEqual({
      kind: 'transfer_or_spend',
      firstTwo: ['Ama Perera paid me back', 'Nimal Fernando paid me back'],
      balances: [100_000, 100_000],
      lines: [
        ['Test savings', 100_000],
        ['Unidentified money', -100_000],
      ],
    });
  });

  it('settles the person the statement row names by alias and closes the question (J5)', async () => {
    const { user, ama, nimal } = await setup('ppl-alias');
    const received = await receive(user);
    await statementNaming(user, 'TRANSFER AMA PERERA', 100_000);
    const [a, n, open, resolved] = await Promise.all([
      balanceOf(user, ama),
      balanceOf(user, nimal),
      questionsOf(user),
      questionsOf(user, 'auto_resolved'),
    ]);
    expect({
      balances: [a.balance, n.balance],
      open: open.length,
      resolved: resolved.map((q) => q.kind),
      lines: await linesOf(user, received.detail!.transactionId!),
    }).toStrictEqual({
      balances: [0, 100_000],
      open: 0,
      resolved: ['transfer_or_spend'],
      lines: [
        ['Test savings', 100_000],
        ['Ama Perera', -100_000],
      ],
    });
  });

  it('settles what is owed and asks person_overpaid about the rest', async () => {
    const { user, ama } = await setup('ppl-over');
    const bytes = statementFile({
      account: '8000000001',
      opening: 1_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [{ date: '2026-11-21', desc: 'TRANSFER AMA PERERA', amount: 150_000 }],
    });
    await asUser(
      user,
      async (ctx) =>
        importStatement(ctx, { fileName: 'nov.txt', bytes, mimeType: 'text/plain', via: 'test' }),
      { now: NOW },
    );
    const [open, a] = await Promise.all([questionsOf(user), balanceOf(user, ama)]);
    expect({ kinds: open.map((q) => q.kind), ama: a.balance }).toStrictEqual({
      kinds: ['person_overpaid'],
      ama: 0,
    });
  });
});
