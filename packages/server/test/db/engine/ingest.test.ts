/** ingestSms against Postgres (ARCHITECTURE.md §5.1). Each test builds its own user and places. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ingestSms } from '../../../src/ingest.ts';
import { importStatement } from '../../../src/imports.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { balanceOf, createBank, linesOf, NOW, questionsOf, roleId, transactionsOf } from './helpers.ts';
import { sms, statementFile, testBank } from './testbank.ts';

const AT = '2026-11-17T14:36:02+05:30';

async function send(user: TestUser, text: string, receivedAt = AT, sender = 'TESTBANK') {
  return asUser(user, async (ctx) => ingestSms(ctx, { text, sender, receivedAt, via: 'test' }), {
    now: NOW,
  });
}

async function storedSenders(user: TestUser): Promise<string[]> {
  return asUser(user, async (ctx) => {
    const rows = await ctx.tx<{ sender: string }[]>`select sender from nett.originals order by created_at`;
    return rows.map((r) => r.sender);
  });
}

/** A second bank whose parser reads exactly the same texts as the test bank. */
const twinBank = { ...testBank, bankCode: 'twinbank', displayName: 'Twin Bank', smsSenders: ['TWINBANK'] };

async function originalsCount(user: TestUser): Promise<number> {
  return asUser(user, async (ctx) => {
    const [row] = await ctx.tx<{ n: bigint }[]>`select count(*) as n from nett.originals`;
    return Number(row?.n ?? 0);
  });
}

const cafe = sms({
  type: 'purchase',
  card: '1234',
  amount: '850.00',
  ccy: 'LKR',
  merchant: 'SAMPLE CAFE',
  at: '2026-11-17T14:34:00+05:30',
});

describe('ingestSms', () => {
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
      name: 'Test card',
      aliases: [
        { kind: 'card_last4', value: '1234' },
        { kind: 'account_number', value: '8000000001' },
        { kind: 'account_suffix', value: '0001' },
      ],
    });
    return { user, bank };
  }

  it('drops an OTP before anything is stored', async () => {
    const { user } = await setup('sms-otp');
    const result = await send(user, 'Please use the following OTP: 000000 to complete your login.');
    expect(result).toStrictEqual({ status: 'dropped', detail: { outcome: 'otp' } });
    await expect(originalsCount(user)).resolves.toBe(0);
  });

  it('ignores the same SMS twice', async () => {
    const { user } = await setup('sms-dup');
    await expect(send(user, cafe)).resolves.toMatchObject({ status: 'accepted' });
    await expect(send(user, cafe)).resolves.toStrictEqual({ status: 'duplicate' });
    await expect(transactionsOf(user)).resolves.toHaveLength(1);
  });

  it('stores an alert with no usable sender under its bank’s sender id (D-048)', async () => {
    const { user } = await setup('sms-nosender');
    await expect(send(user, cafe, AT, '')).resolves.toMatchObject({
      status: 'accepted',
      detail: { outcome: 'estimated' },
    });
    await expect(send(user, cafe, AT, 'Mum')).resolves.toStrictEqual({ status: 'duplicate' });
    await expect(storedSenders(user)).resolves.toStrictEqual(['TESTBANK']);
    await expect(transactionsOf(user)).resolves.toHaveLength(1);
  });

  it('drops an alert with no usable sender that no bank of the user’s reads, or that two do (D-048)', async () => {
    const restoreTwin = swapParsersForTests([testBank, twinBank]);
    try {
      const { user } = await setup('sms-twin');
      await createBank(user, {
        name: 'Twin card',
        bankCode: 'twinbank',
        aliases: [{ kind: 'card_last4', value: '1234' }],
      });
      const results = [
        await send(user, cafe, AT, ''),
        await send(user, 'See you at the cafe at 6', AT, ''),
        // By sender it is unambiguous: stored at that bank.
        await send(user, cafe, AT, 'TWINBANK'),
      ];
      expect(results.map((r) => [r.status, r.detail?.outcome])).toStrictEqual([
        ['dropped', 'sender_not_allowed'],
        ['dropped', 'sender_not_allowed'],
        ['accepted', 'estimated'],
      ]);
      await expect(storedSenders(user)).resolves.toStrictEqual(['TWINBANK']);
    } finally {
      restoreTwin();
    }
  });

  it('never stores a text from a sender the user has no account at (D-030)', async () => {
    const user = await createTestUser('sms-nobank');
    users.push(user);
    const result = await send(user, cafe);
    expect(result).toStrictEqual({ status: 'dropped', detail: { outcome: 'sender_not_allowed' } });
    await expect(originalsCount(user)).resolves.toBe(0);
    await expect(transactionsOf(user)).resolves.toHaveLength(0);
  });

  it('turns a card purchase into an estimated transaction with a question', async () => {
    const { user, bank } = await setup('sms-purchase');
    const result = await send(user, cafe);
    expect(result).toMatchObject({ status: 'accepted', detail: { outcome: 'estimated' } });
    const [txn] = await transactionsOf(user);
    expect(txn).toMatchObject({ kind: 'purchase', state: 'estimated', source: 'sms' });
    await expect(linesOf(user, txn!.id)).resolves.toStrictEqual([
      ['Test card', -85_000],
      ['Uncategorised', 85_000],
    ]);
    await expect(balanceOf(user, bank)).resolves.toStrictEqual({ balance: -85_000, cleared: 0 });
    const [question] = await questionsOf(user);
    expect(question).toMatchObject({
      kind: 'categorize',
      transaction_id: txn!.id,
      prompt: 'Rs 850.00 at SAMPLE CAFE on 17 Nov. What was it?',
    });
  });

  it('confirms the estimate when the statement arrives, without a duplicate (J2)', async () => {
    const { user, bank } = await setup('sms-j2');
    await send(user, cafe);
    const file = statementFile({
      account: '8000000001',
      opening: 1_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [{ date: '2026-11-18', desc: 'PURCHASE SAMPLE CAFE', amount: -85_000 }],
    });
    const result = await asUser(
      user,
      async (ctx) =>
        importStatement(ctx, { fileName: 'nov.txt', bytes: file, mimeType: 'text/plain', via: 'test' }),
      { now: NOW },
    );
    expect(result.summary).toMatchObject({ matchedEstimates: 1, created: 0 });
    const all = await transactionsOf(user);
    const purchases = all.filter((t) => t.kind === 'purchase');
    expect(purchases).toHaveLength(1);
    expect(purchases[0]).toMatchObject({ state: 'confirmed', source: 'sms' });
    await expect(balanceOf(user, bank)).resolves.toStrictEqual({ balance: 915_000, cleared: 915_000 });
  });

  it('links a decline to the retry that went through on another card', async () => {
    const { user } = await setup('sms-decline');
    await createBank(user, { name: 'Other card', aliases: [{ kind: 'card_last4', value: '9999' }] });
    const declined = await send(
      user,
      sms({
        type: 'declined',
        amount: '1,250.00',
        ccy: 'LKR',
        merchant: 'SAMPLE FOOD DELIVERY',
        at: '2026-11-28T12:43:00+05:30',
      }),
      '2026-11-28T12:43:30+05:30',
    );
    expect(declined).toMatchObject({ detail: { outcome: 'event' } });
    const retry = await send(
      user,
      sms({
        type: 'purchase',
        card: '9999',
        amount: '1,250.00',
        ccy: 'LKR',
        merchant: 'SAMPLE FOOD DELIVERY',
        at: '2026-11-28T12:47:00+05:30',
      }),
      '2026-11-28T12:47:10+05:30',
    );
    const events = await asUser(
      user,
      async (ctx) =>
        ctx.tx<
          { resolution: string; linked_transaction_id: string | null }[]
        >`select resolution, linked_transaction_id from nett.sms_events`,
    );
    expect([...events]).toStrictEqual([
      { resolution: 'linked', linked_transaction_id: retry.detail?.transactionId },
    ]);
  });

  it('voids the open authorisation a cancellation names', async () => {
    const { user } = await setup('sms-cancel');
    const purchase = await send(
      user,
      sms({
        type: 'purchase',
        card: '1234',
        amount: '1,250.00',
        ccy: 'LKR',
        merchant: 'SAMPLE FOOD DELIVERY',
        at: '2026-11-28T12:43:00+05:30',
      }),
      '2026-11-28T12:43:30+05:30',
    );
    const cancel = await send(
      user,
      sms({ type: 'cancelled', card: '1234', merchant: 'SAMPLE FOOD DELIVERY' }),
      '2026-11-28T13:10:00+05:30',
    );
    expect(cancel).toMatchObject({
      detail: { outcome: 'event', transactionId: purchase.detail?.transactionId },
    });
    const [txn] = await transactionsOf(user);
    expect(txn).toMatchObject({ state: 'void' });
    await expect(questionsOf(user)).resolves.toHaveLength(0);
  });

  it('asks when a cancellation matches no open authorisation', async () => {
    const { user } = await setup('sms-cancel-ask');
    await send(
      user,
      sms({ type: 'cancelled', card: '1234', merchant: 'NOTHING HERE' }),
      '2026-11-28T13:10:00+05:30',
    );
    const [question] = await questionsOf(user);
    expect(question).toMatchObject({ kind: 'cancel_ambiguous', urgent: true });
  });

  it('pairs a transfer out of one bank with the credit into the other (one transaction)', async () => {
    const { user, bank } = await setup('sms-pair');
    const other = await createBank(user, {
      name: 'Second bank',
      aliases: [{ kind: 'account_suffix', value: '0002' }],
    });
    const out = await send(
      user,
      sms({
        type: 'transfer',
        acct: '0002',
        amount: '50,000.00',
        ccy: 'LKR',
        at: '2026-11-04T09:00:00+05:30',
      }),
      '2026-11-04T09:00:05+05:30',
    );
    await expect(questionsOf(user)).resolves.toHaveLength(1);
    const credit = await send(
      user,
      sms({ type: 'credit', acct: '0001', amount: '50,000.00', ccy: 'LKR', at: '2026-11-04T09:01:00+05:30' }),
      '2026-11-04T09:01:05+05:30',
    );
    expect(credit.detail).toMatchObject({ outcome: 'joined', transactionId: out.detail?.transactionId });
    await expect(transactionsOf(user)).resolves.toMatchObject([{ kind: 'transfer', state: 'estimated' }]);
    await expect(linesOf(user, out.detail!.transactionId!)).resolves.toStrictEqual([
      ['Second bank', -5_000_000],
      ['Test card', 5_000_000],
    ]);
    const [open, mine, theirs] = await Promise.all([
      questionsOf(user),
      balanceOf(user, bank),
      balanceOf(user, other),
    ]);
    expect({ open: open.length, mine: mine.balance, theirs: theirs.balance }).toStrictEqual({
      open: 0,
      mine: 5_000_000,
      theirs: -5_000_000,
    });
  });

  it('fills the cash wallet from an ATM withdrawal and splits a known folded fee', async () => {
    const { user } = await setup('sms-atm');
    await send(
      user,
      sms({
        type: 'atm',
        acct: '0001',
        amount: '5,030.00',
        ccy: 'LKR',
        folded: 'yes',
        at: '2026-11-26T10:00:00+05:30',
      }),
      '2026-11-26T10:00:30+05:30',
    );
    const [txn] = await transactionsOf(user);
    await expect(linesOf(user, txn!.id)).resolves.toStrictEqual([
      ['Test card', -503_000],
      ['Cash', 500_000],
      ['Bank fees', 3000],
    ]);
    const cash = await asUser(user, async (ctx) => roleId(ctx, 'cash_wallet'));
    await expect(balanceOf(user, cash)).resolves.toMatchObject({ balance: 500_000 });
  });

  it('asks which account an unknown card is, and answering can reprocess (route_account)', async () => {
    const { user } = await setup('sms-unrouted');
    const result = await send(
      user,
      sms({
        type: 'purchase',
        card: '5555',
        amount: '100.00',
        ccy: 'LKR',
        merchant: 'SAMPLE SHOP',
        at: '2026-11-17T10:00:00+05:30',
      }),
    );
    expect(result.detail?.outcome).toBe('unrouted');
    const [question] = await questionsOf(user);
    expect(question).toMatchObject({ kind: 'route_account', urgent: true });
    await expect(transactionsOf(user)).resolves.toHaveLength(0);
  });

  it('replaces an FX estimate with the statement amount and learns the rate', async () => {
    const { user } = await setup('sms-fx');
    await send(
      user,
      sms({
        type: 'purchase',
        card: '1234',
        amount: '3.50',
        ccy: 'USD',
        merchant: 'EXAMPLEHOST.COM',
        at: '2026-11-16T06:12:00+05:30',
      }),
    );
    const [estimateTxn] = await transactionsOf(user);
    await expect(linesOf(user, estimateTxn!.id)).resolves.toStrictEqual([
      ['Test card', -121_100],
      ['Uncategorised', 121_100],
    ]);
    const file = statementFile({
      account: '8000000001',
      opening: 1_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [{ date: '2026-11-18', desc: 'PURCHASE EXAMPLEHOST.COM', amount: -120_450 }],
    });
    const result = await asUser(
      user,
      async (ctx) =>
        importStatement(ctx, { fileName: 'nov.txt', bytes: file, mimeType: 'text/plain', via: 'test' }),
      { now: NOW },
    );
    expect(result.summary).toMatchObject({ fxReplaced: 1, matchedEstimates: 1, created: 0 });
    await expect(linesOf(user, estimateTxn!.id)).resolves.toStrictEqual([
      ['Test card', -120_450],
      ['Uncategorised', 120_450],
    ]);
    const rates = await asUser(
      user,
      async (ctx) => ctx.tx<{ rate_ppm: bigint }[]>`select rate_ppm from nett.fx_rates`,
    );
    expect(rates.map((r) => Number(r.rate_ppm))).toStrictEqual([344_142_857]);
  });

  it('shows the posted amount in the open question once the statement replaces an FX estimate', async () => {
    const { user } = await setup('sms-fx-question');
    await send(
      user,
      sms({
        type: 'purchase',
        card: '1234',
        amount: '3.50',
        ccy: 'USD',
        merchant: 'EXAMPLEHOST.COM',
        at: '2026-11-16T06:12:00+05:30',
      }),
    );
    const file = statementFile({
      account: '8000000001',
      opening: 1_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [{ date: '2026-11-18', desc: 'PURCHASE EXAMPLEHOST.COM', amount: -120_450 }],
    });
    await asUser(
      user,
      async (ctx) =>
        importStatement(ctx, { fileName: 'nov.txt', bytes: file, mimeType: 'text/plain', via: 'test' }),
      { now: NOW },
    );
    const [question] = await questionsOf(user);
    expect(question?.prompt).toBe('Rs 1,204.50 at EXAMPLEHOST.COM on 16 Nov. What was it?');
  });

  it('flags an estimate the statement never posted', async () => {
    const { user } = await setup('sms-never');
    await send(
      user,
      sms({
        type: 'purchase',
        card: '1234',
        amount: '850.00',
        ccy: 'LKR',
        merchant: 'SAMPLE CAFE',
        at: '2026-11-05T12:00:00+05:30',
      }),
      '2026-11-05T12:00:30+05:30',
    );
    const file = statementFile({
      account: '8000000001',
      opening: 1_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [{ date: '2026-11-20', desc: 'INTEREST', amount: 100 }],
    });
    const result = await asUser(
      user,
      async (ctx) =>
        importStatement(ctx, { fileName: 'nov.txt', bytes: file, mimeType: 'text/plain', via: 'test' }),
      { now: NOW },
    );
    expect(result.summary).toMatchObject({ flaggedNeverPosted: 1 });
    const all = await transactionsOf(user);
    const flagged = all.find((t) => t.kind === 'purchase');
    expect(flagged).toMatchObject({ state: 'needs_review', review_reason: 'never_posted' });
    const open = await questionsOf(user);
    expect(open.map((q) => q.kind).toSorted()).toStrictEqual(['categorize', 'never_posted']);
  });

  it('keeps users apart: the same SMS text is a new original for another user', async () => {
    const { user: a } = await setup('sms-iso-a');
    const { user: b } = await setup('sms-iso-b');
    await send(a, cafe);
    await expect(send(b, cafe)).resolves.toMatchObject({ status: 'accepted' });
    await expect(transactionsOf(a)).resolves.toHaveLength(1);
    await expect(transactionsOf(b)).resolves.toHaveLength(1);
  });
});
