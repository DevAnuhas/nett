/**
 * Bank feed holds people can see and get past, on real Postgres (D-128): a posting without a
 * description, held messages leaving and coming back to the queue, and a savings move the feed
 * already has. Each test makes its own owner. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accounts, entries, planning, review } from '@nett/server';
import type { QuestionOption } from '@nett/core/types.ts';
import { asUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import {
  booked,
  feedKit,
  nextCapture,
  NOW,
  statementFile,
  swapParsersForTests,
  testBank,
} from './feed-kit.ts';
import type { FeedWorld } from './feed-kit.ts';
import { heldOn, holdSteps, LKR, originalIdsOf, smsOriginals, transactionState } from './feed-hold-kit.ts';
import { call } from './mcp-kit.ts';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : '';
}

async function smsEvidence(world: FeedWorld, transactionId: string): Promise<number | undefined> {
  const [row] = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ n: number }[]>`
      select count(*)::int as n from nett.evidence where transaction_id = ${transactionId} and role = 'sms'`,
  );
  return row?.n;
}

/** The open payday question, its confirm option and its cycle. */
async function savingsQuestion(world: FeedWorld) {
  const [question] = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ id: string; options: QuestionOption[]; context: { cycleId: string } }[]>`
      select id, options, context from nett.questions where kind = 'savings_transfer' and status = 'open'`,
  );
  const confirm = question?.options.find((option) => option.action.type === 'confirm_savings');
  if (question === undefined || confirm === undefined) throw new Error('no savings question');
  return { id: question.id, confirmId: confirm.id, cycleId: question.context.cycleId };
}

async function answerSavings(
  world: FeedWorld,
  asked: { id: string; confirmId: string },
  confirmNotDuplicate?: boolean,
) {
  return asUser(
    world.user,
    async (ctx) =>
      review.answerQuestion(ctx, {
        questionId: asked.id,
        answer: { optionId: asked.confirmId, confirmNotDuplicate },
      }),
    { now: NOW },
  );
}

/** What an agent sees of a write: the error's code and refusal, or done. */
function toolOutcome(result: { isError: boolean; text: string }): string {
  return result.isError ? result.text.slice(0, result.text.indexOf(')') + 1) : 'done';
}

/** A booked 10.00 at the cafe, with its own event. */
function cafeTen() {
  return booked({ amount: LKR(-1000), description: 'Sample cafe' });
}

const MOVED_WORDS =
  'This transfer may already be in the bank feed: Rs 50,000.00 out on 9 Dec, Sample savings transfer. If that is this transfer, skip the savings.';

describe('bank feed holds a person can see and get past', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });
  const kit = feedKit(users);
  const { workspace, feed, add, ingestSms, observedMovements, salaried, heldMessages, importFile } = kit;
  const { heldCafe, settledByAdd } = holdSteps(kit);

  /** After a void gave the message back: added by hand again, the entries that list it as their SMS. */
  async function resettled(world: FeedWorld, originalId: unknown) {
    const again = await add(world, {
      description: 'Sample cafe',
      amount: LKR(1000),
      confirmNotDuplicate: true,
    });
    const rows = await asUser(
      world.user,
      async (ctx) => ctx.tx<{ transaction_id: string }[]>`
        select transaction_id from nett.evidence where original_id = ${String(originalId)} and role = 'sms'`,
    );
    return { again: again.id, listedOn: rows.map((row) => row.transaction_id) };
  }

  /**
   * A held credit that settled into the typed starting balance of a newly opened account, once the
   * feed linked that starting balance; and that account's first statement, which replaces it.
   */
  async function creditSettledIntoStartingBalance() {
    const world = await workspace();
    const opened = await asUser(
      world.user,
      async (ctx) => {
        const account = await accounts.createAccount(ctx, {
          kind: 'bank',
          name: 'Sample opened',
          currency: 'LKR',
          startingBalanceMinor: 1000,
        });
        // The synthetic bank's code, as createBank sets it (the catalog lists only real banks).
        await ctx.tx`update nett.accounts set bank_code = 'testbank' where id = ${account.id}`;
        await accounts.addAlias(ctx, account.id, { kind: 'account_number', value: '8000077777' });
        const [starting] = await ctx.tx<{ id: string }[]>`
          select t.id from nett.transactions t join nett.ledger_lines l on l.transaction_id = t.id
          where t.kind = 'opening_balance' and l.account_id = ${account.id}`;
        return { accountId: account.id, startingId: starting!.id };
      },
      { now: NOW },
    );
    const today = { purchaseDate: '2026-12-09', bookingDate: undefined };
    const batch = { ...world.batch, accountId: opened.accountId, sourceId: crypto.randomUUID() };
    await feed(world, {
      ...batch,
      rows: [booked({ ...today, amount: LKR(1080), description: 'Sample refund desk' })],
    });
    const credit = await ingestSms(world, {
      type: 'credit',
      amount: '10.00',
      acct: '7777',
      at: '2026-12-09T09:00:00Z',
    });
    // The feed links the typed starting balance, and the held credit settles into it.
    const link = booked({
      ...today,
      amount: LKR(1000),
      description: 'Sample opening',
      matchTransactionId: opened.startingId,
    });
    await expect(feed(world, nextCapture(batch, [link]))).resolves.toMatchObject({
      structured: { rows: [{ action: 'link', transactionId: opened.startingId }] },
    });
    await expect(smsOriginals(world, opened.startingId)).resolves.toStrictEqual([credit.detail?.originalId]);
    const firstStatement = statementFile({
      account: '8000077777',
      opening: 50_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [{ date: '2026-11-18', desc: 'PURCHASE SAMPLE MART', amount: -1500 }],
    });
    return { world, opened, originalId: credit.detail?.originalId, firstStatement };
  }

  it('treats a feed posting without a description as no name, for a later SMS and a manual add', async () => {
    const world = await workspace();
    // The bank booked 52.50 with a tip; the feed gave no description.
    await feed(world, { ...world.batch, rows: [booked({ amount: LKR(-5250), description: undefined })] });
    const sms = await ingestSms(world, { type: 'purchase', amount: '50.00', merchant: 'SAMPLE CAFE' });
    expect(sms.detail).toMatchObject({ outcome: 'unrouted' });
    const refused = await add(world, { description: 'Sample cafe', amount: LKR(5000) }).catch(
      (error: unknown) => error,
    );
    expect(refused).toMatchObject({ code: 'conflict', detail: { refusal: 'bank_feed_duplicate' } });
    expect(messageOf(refused)).toBe(
      'This may already be in the bank feed: Rs 52.50 out on 3 Dec. Nothing was added.',
    );
    await expect(observedMovements(world)).resolves.toMatchObject([{ source: 'agent', amount_minor: -5250 }]);
  });

  it('lists messages held at one moment newest-received first', async () => {
    const world = await workspace();
    await feed(world, { ...world.batch, rows: [booked({ amount: LKR(-1080), description: 'Sample cafe' })] });
    // Both held by requests on one clock: received 09:00 and 09:05, held at the same moment.
    const early = await ingestSms(world, {
      type: 'purchase',
      amount: '10.00',
      merchant: 'SAMPLE CAFE',
      at: '2026-12-03T09:00:00Z',
    });
    const late = await ingestSms(world, {
      type: 'purchase',
      amount: '10.00',
      merchant: 'SAMPLE CAFE',
      at: '2026-12-03T09:05:00Z',
    });
    await expect(heldMessages(world).then(originalIdsOf)).resolves.toStrictEqual([
      late.detail?.originalId,
      early.detail?.originalId,
    ]);
  });

  it('still lists held messages when one carries a malformed held time', async () => {
    const { world, originalId } = await heldCafe();
    await asUser(
      world.user,
      async (ctx) => ctx.tx`
        update nett.originals set parse = parse || '{"heldAt": "not a time"}'::jsonb where id = ${String(originalId)}`,
    );
    await expect(heldMessages(world).then(originalIdsOf)).resolves.toStrictEqual([originalId]);
  });

  it('lets a held message go once the person adds that payment by hand, as its evidence', async () => {
    const world = await workspace();
    await feed(world, { ...world.batch, rows: [booked({ amount: LKR(-1080), description: 'Sample cafe' })] });
    const sms = await ingestSms(world, { type: 'purchase', amount: '10.00', merchant: 'SAMPLE CAFE' });
    await expect(heldMessages(world)).resolves.toMatchObject([{ originalId: sms.detail?.originalId }]);
    await expect(add(world, { description: 'Sample cafe', amount: LKR(1000) })).rejects.toMatchObject({
      detail: { refusal: 'bank_feed_duplicate' },
    });
    const added = await add(world, {
      description: 'Sample cafe',
      amount: LKR(1000),
      confirmNotDuplicate: true,
    });
    await expect(heldMessages(world)).resolves.toStrictEqual([]);
    await expect(smsEvidence(world, added.id)).resolves.toBe(1);
  });

  it('lets a held message go once a later capture posts exactly that payment', async () => {
    const world = await workspace();
    await feed(world, { ...world.batch, rows: [booked({ amount: LKR(-1080), description: 'Sample cafe' })] });
    await ingestSms(world, { type: 'purchase', amount: '10.00', merchant: 'SAMPLE CAFE' });
    const later = await feed(
      world,
      nextCapture(world.batch, [booked({ amount: LKR(-1000), description: 'Sample cafe' })]),
    );
    expect(later.structured.rows).toMatchObject([{ action: 'create' }]);
    await expect(heldMessages(world)).resolves.toStrictEqual([]);
    const movements = await observedMovements(world);
    expect(movements.map((row) => row.amount_minor)).toStrictEqual([-1080, -1000]);
    await expect(smsEvidence(world, movements[1]!.id)).resolves.toBe(1);
  });

  /** A salary that opened a pay cycle proposing 50,000.00 to savings, and a feed that booked that move today. */
  async function movedAlready() {
    const world = await workspace();
    const { salaryId } = await salaried(world, 25);
    await add(world, {
      direction: 'in',
      description: 'SAMPLE EMPLOYER SALARY',
      amount: LKR(25_000_000),
      incomeAccountId: salaryId,
    });
    const moved = booked({
      amount: LKR(-5_000_000),
      description: 'Sample savings transfer',
      purchaseDate: '2026-12-09',
      bookingDate: undefined,
    });
    await expect(feed(world, { ...world.batch, rows: [moved] })).resolves.toMatchObject({
      structured: { rows: [{ action: 'create' }] },
    });
    return { world, asked: await savingsQuestion(world) };
  }

  it('refuses a savings move from the plan that the feed already has, naming it', async () => {
    const { world, asked } = await movedAlready();
    const refused = await asUser(
      world.user,
      async (ctx) =>
        planning.setPlan(ctx, { section: 'savings_decision', cycleId: asked.cycleId, decision: 'confirm' }),
      { now: NOW },
    ).catch((error: unknown) => error);
    expect(refused).toMatchObject({ code: 'conflict', detail: { refusal: 'bank_feed_duplicate' } });
    expect(messageOf(refused)).toContain(MOVED_WORDS);
  });

  it('refuses the payday answer too, and moves it once the person says it is another transfer', async () => {
    const { world, asked } = await movedAlready();
    await expect(answerSavings(world, asked)).rejects.toMatchObject({
      code: 'conflict',
      detail: { refusal: 'bank_feed_duplicate' },
    });
    await expect(answerSavings(world, asked, true)).resolves.toMatchObject({ questionId: asked.id });
    const transfers = await asUser(
      world.user,
      async (ctx) => ctx.tx<{ n: number }[]>`
        select count(*)::int as n from nett.transactions where kind = 'transfer' and description like 'Savings:%'`,
    );
    expect(transfers[0]?.n).toBe(1);
  });

  describe('which payment a held message settles into', () => {
    it('settles only the message whose merchant the added payment names, oldest first among those', async () => {
      const world = await workspace();
      // A feed booking with no name holds both messages of the morning.
      await feed(world, { ...world.batch, rows: [booked({ amount: LKR(-1050), description: undefined })] });
      const cafe = await ingestSms(world, {
        type: 'purchase',
        amount: '10.00',
        merchant: 'SAMPLE CAFE',
        at: '2026-12-03T09:00:00Z',
      });
      const bus = await ingestSms(world, {
        type: 'purchase',
        amount: '10.00',
        merchant: 'SAMPLE BUS',
        at: '2026-12-03T09:05:00Z',
      });
      const added = await add(world, {
        description: 'Sample bus',
        amount: LKR(1000),
        confirmNotDuplicate: true,
      });
      await expect(smsOriginals(world, added.id)).resolves.toStrictEqual([bus.detail?.originalId]);
      await expect(heldMessages(world).then(originalIdsOf)).resolves.toStrictEqual([cafe.detail?.originalId]);
    });

    it('never lets a settlement with a person take a held message, even one it would fit', async () => {
      const world = await workspace();
      // A credit names no merchant, so only the amount and day could tie it to a payment.
      await feed(world, {
        ...world.batch,
        rows: [booked({ amount: LKR(1080), description: 'Sample refund desk' })],
      });
      const credit = await ingestSms(world, { type: 'credit', amount: '10.00' });
      expect(credit.detail).toMatchObject({ outcome: 'unrouted' });
      const settled = await asUser(
        world.user,
        async (ctx) => {
          const person = await accounts.createAccount(ctx, { kind: 'person', name: 'Sample Ama' });
          return entries.settlePerson(ctx, {
            personId: person.id,
            accountId: world.bankId,
            amount: LKR(1000),
            direction: 'they_paid_me',
            date: '2026-12-03',
          });
        },
        { now: NOW },
      );
      await expect(smsOriginals(world, settled.id)).resolves.toStrictEqual([]);
      await expect(heldMessages(world).then(originalIdsOf)).resolves.toStrictEqual([
        credit.detail?.originalId,
      ]);
    });

    it('keeps a message held from before its merchant was kept, whatever is added', async () => {
      const world = await workspace();
      await feed(world, {
        ...world.batch,
        rows: [booked({ amount: LKR(1080), description: 'Sample refund desk' })],
      });
      const credit = await ingestSms(world, { type: 'credit', amount: '10.00' });
      // As a message held by the first release stored it: amount and day, no merchant key.
      await testSql()`update nett.originals set parse = parse #- '{held,merchant}' where id = ${String(credit.detail?.originalId)}`;
      const added = await add(world, {
        direction: 'in',
        description: 'Sample refund',
        amount: LKR(1000),
        confirmNotDuplicate: true,
      });
      await expect(smsOriginals(world, added.id)).resolves.toStrictEqual([]);
      await expect(heldMessages(world).then(originalIdsOf)).resolves.toStrictEqual([
        credit.detail?.originalId,
      ]);
    });

    it('keeps the message held when the added payment is another day or another amount', async () => {
      const { world, originalId } = await heldCafe();
      const otherDay = await add(world, {
        description: 'Sample cafe',
        amount: LKR(1000),
        date: '2026-12-04',
        confirmNotDuplicate: true,
      });
      const otherAmount = await add(world, {
        description: 'Sample cafe',
        amount: LKR(1001),
        confirmNotDuplicate: true,
      });
      await expect(smsOriginals(world, otherDay.id)).resolves.toStrictEqual([]);
      await expect(smsOriginals(world, otherAmount.id)).resolves.toStrictEqual([]);
      await expect(heldMessages(world).then(originalIdsOf)).resolves.toStrictEqual([originalId]);
    });

    it('keeps the message held when two new payments could each be it', async () => {
      const { world, originalId } = await heldCafe();
      const twins = [
        booked({ amount: LKR(-1000), description: 'Sample cafe' }),
        booked({ amount: LKR(-1000), description: 'Sample cafe' }),
      ];
      await expect(feed(world, nextCapture(world.batch, twins))).resolves.toMatchObject({
        structured: { rows: [{ action: 'create' }, { action: 'create' }] },
      });
      await expect(heldMessages(world).then(originalIdsOf)).resolves.toStrictEqual([originalId]);
    });

    it('keeps a message held that the join would still find two or more payments for', async () => {
      const world = await workspace();
      await feed(world, { ...world.batch, rows: [cafeTen(), cafeTen()] });
      const sms = await ingestSms(world, { type: 'purchase', amount: '10.00', merchant: 'SAMPLE CAFE' });
      expect(sms.detail).toMatchObject({ outcome: 'unrouted' });
      // A third identical payment is one more the message could be, never the one it is.
      await expect(feed(world, nextCapture(world.batch, [cafeTen()]))).resolves.toMatchObject({
        structured: { rows: [{ action: 'create' }] },
      });
      await expect(heldMessages(world).then(originalIdsOf)).resolves.toStrictEqual([sms.detail?.originalId]);
    });

    it('gives the payment to the oldest of two messages it fits, and keeps the other held', async () => {
      const world = await workspace();
      await feed(world, {
        ...world.batch,
        rows: [booked({ amount: LKR(1080), description: 'Sample refund desk' })],
      });
      // Two genuine alerts: each prints its own time, so neither is the other sent twice.
      const older = await ingestSms(world, { type: 'credit', amount: '10.00', at: '2026-12-03T09:00:00Z' });
      const newer = await ingestSms(world, { type: 'credit', amount: '10.00', at: '2026-12-03T09:05:00Z' });
      expect([older.detail?.outcome, newer.detail?.outcome]).toStrictEqual(['unrouted', 'unrouted']);
      await expect(heldMessages(world).then(originalIdsOf)).resolves.toHaveLength(2);
      const added = await add(world, {
        direction: 'in',
        description: 'Sample refund',
        amount: LKR(1000),
        confirmNotDuplicate: true,
      });
      await expect(smsOriginals(world, added.id)).resolves.toStrictEqual([older.detail?.originalId]);
      await expect(heldMessages(world).then(originalIdsOf)).resolves.toStrictEqual([
        newer.detail?.originalId,
      ]);
    });

    it('never lets a receipt take a held message, even one it would fit', async () => {
      const world = await workspace();
      await feed(world, {
        ...world.batch,
        rows: [booked({ amount: LKR(-1080), description: 'Sample transfer desk' })],
      });
      // A transfer names no merchant, so only the amount and day could tie it to a payment.
      const transfer = await ingestSms(world, { type: 'transfer', amount: '10.00' });
      expect(transfer.detail).toMatchObject({ outcome: 'unrouted' });
      const receipt = await asUser(
        world.user,
        async (ctx) =>
          entries.attachReceipt(ctx, {
            bytes: Uint8Array.of(255, 216, 255, 9),
            mimeType: 'image/jpeg',
            via: 'web',
            accountId: world.bankId,
            extracted: { merchant: 'Sample bakery', date: '2026-12-03', total: LKR(1000) },
          }),
        { now: NOW },
      );
      expect(receipt).toMatchObject({ created: true });
      await expect(smsOriginals(world, receipt.transactionId)).resolves.toStrictEqual([]);
      await expect(heldMessages(world).then(originalIdsOf)).resolves.toStrictEqual([
        transfer.detail?.originalId,
      ]);
    });

    it('settles a held message into the payment a later capture links', async () => {
      const world = await workspace();
      await feed(world, {
        ...world.batch,
        rows: [booked({ amount: LKR(-1080), description: 'Sample cafe' })],
      });
      // Added before the message arrived, so the message has nothing to settle into yet.
      const entry = await add(world, {
        description: 'Sample cafe',
        amount: LKR(1000),
        confirmNotDuplicate: true,
      });
      const sms = await ingestSms(world, { type: 'purchase', amount: '10.00', merchant: 'SAMPLE CAFE' });
      expect(sms.detail).toMatchObject({ outcome: 'unrouted' });
      const link = booked({ amount: LKR(-1000), description: 'Sample cafe', matchTransactionId: entry.id });
      await expect(feed(world, nextCapture(world.batch, [link]))).resolves.toMatchObject({
        structured: { rows: [{ action: 'link', transactionId: entry.id }] },
      });
      await expect(smsOriginals(world, entry.id)).resolves.toStrictEqual([sms.detail?.originalId]);
      await expect(heldMessages(world)).resolves.toStrictEqual([]);
    });
  });

  it('lets an agent record a receipt or a settle-up the feed may have, once the person says it is another', async () => {
    const world = await workspace();
    await feed(world, {
      ...world.batch,
      rows: [
        booked({ amount: LKR(-1080), description: 'Sample cafe' }),
        booked({ amount: LKR(2000), description: 'Sample transfer' }),
      ],
    });
    const person = await asUser(
      world.user,
      async (ctx) => accounts.createAccount(ctx, { kind: 'person', name: 'Sample friend' }),
      { now: NOW },
    );
    const receipt = {
      imageBase64: 'AQID',
      mimeType: 'image/jpeg',
      accountId: world.bankId,
      extracted: { merchant: 'Sample cafe', date: '2026-12-03', total: LKR(1000) },
    };
    const settle = {
      personId: person.id,
      amount: LKR(2000),
      direction: 'they_paid_me',
      accountId: world.bankId,
      date: '2026-12-03',
    };
    const tries = [
      await call(world.handler, world.write, 'attach_receipt', receipt),
      await call(world.handler, world.write, 'attach_receipt', { ...receipt, confirmNotDuplicate: true }),
      await call(world.handler, world.write, 'settle_person', settle),
      await call(world.handler, world.write, 'settle_person', { ...settle, confirmNotDuplicate: true }),
    ];
    expect(tries.map((result) => toolOutcome(result))).toStrictEqual([
      'Error (conflict: bank_feed_duplicate)',
      'done',
      'Error (conflict: bank_feed_duplicate)',
      'done',
    ]);
  });

  describe('a payment a held message settled into, voided or undone', () => {
    it('lets the person undo the add, and holds the message again', async () => {
      const { world, originalId, ticket } = await settledByAdd();
      await expect(
        asUser(world.user, async (ctx) =>
          entries.undoEntry(ctx, { transactionId: ticket.id, flow: 'add', version: ticket.version }),
        ),
      ).resolves.toMatchObject({ voided: true });
      await expect(heldMessages(world).then(originalIdsOf)).resolves.toStrictEqual([originalId]);
      await expect(smsOriginals(world, ticket.id)).resolves.toStrictEqual([]);
      const { again, listedOn } = await resettled(world, originalId);
      expect(listedOn).toStrictEqual([again]);
    });

    it('holds the message again after the app voids the add, once however often it is voided', async () => {
      const { world, originalId, ticket } = await settledByAdd();
      const voidIt = async () =>
        asUser(world.user, async (ctx) => entries.voidTransaction(ctx, ticket.id, 'added by mistake'), {
          now: NOW,
        });
      await voidIt();
      await voidIt();
      await expect(heldMessages(world).then(originalIdsOf)).resolves.toStrictEqual([originalId]);
      await expect(smsOriginals(world, ticket.id)).resolves.toStrictEqual([]);
      const audits = await asUser(
        world.user,
        async (ctx) => ctx.tx<{ n: number }[]>`
          select count(*)::int as n from nett.audit_log
          where action = 'message.held_again' and target_id = ${String(originalId)}`,
      );
      expect(audits[0]?.n).toBe(1);
      const { again, listedOn } = await resettled(world, originalId);
      expect(listedOn).toStrictEqual([again]);
    });

    it('holds the message again when the first statement replaces the starting balance it settled into', async () => {
      const { world, opened, originalId, firstStatement } = await creditSettledIntoStartingBalance();
      const importer = { type: 'web' as const, id: 'sample-import-session', label: 'Sample importer' };
      await expect(
        importFile(world, 'opened.txt', firstStatement, { actor: importer }),
      ).resolves.toMatchObject({ status: 'reconciled' });
      await expect(smsOriginals(world, opened.startingId)).resolves.toStrictEqual([]);
      await expect(heldMessages(world).then(originalIdsOf)).resolves.toStrictEqual([originalId]);
      const [audit] = await asUser(
        world.user,
        async (ctx) => ctx.tx<
          {
            actor_type: string;
            actor_id: string;
            actor_label: string;
            target_type: string;
            detail: unknown;
          }[]
        >`
          select actor_type::text, actor_id, actor_label, target_type, detail from nett.audit_log
          where action = 'message.held_again' and target_id = ${String(originalId)}`,
      );
      expect(audit).toStrictEqual({
        actor_type: 'web',
        actor_id: 'sample-import-session',
        actor_label: 'Sample importer',
        target_type: 'original',
        detail: { transactionId: opened.startingId },
      });
      await expect(transactionState(world, opened.startingId)).resolves.toBe('void');
    });

    it('shows a message held again for 31 days from then, however long ago it arrived', async () => {
      const { world, originalId, firstStatement } = await creditSettledIntoStartingBalance();
      // The first statement comes 40 days after the credit, which the queue's window has long left.
      const later = new Date(NOW.getTime() + 40 * 86_400_000);
      await expect(importFile(world, 'opened.txt', firstStatement, { now: later })).resolves.toMatchObject({
        status: 'reconciled',
      });
      await expect(heldOn(world, later).then(originalIdsOf)).resolves.toStrictEqual([originalId]);
      // And it leaves the queue 31 days after it was held again, like any held message.
      const gone = new Date(later.getTime() + 32 * 86_400_000);
      await expect(heldOn(world, gone).then(originalIdsOf)).resolves.toStrictEqual([]);
    });

    it('still refuses to undo an entry an SMS joined on its own', async () => {
      const world = await workspace();
      const ticket = await asUser(
        world.user,
        async (ctx) => {
          const added = await entries.addTransaction(ctx, {
            accountId: world.bankId,
            description: 'Sample kiosk',
            amount: LKR(1201),
            direction: 'out',
            date: '2026-12-03',
          });
          return { id: added.id, version: await entries.entryVersion(ctx, added.id, 'add') };
        },
        { now: NOW },
      );
      await expect(
        ingestSms(world, { type: 'purchase', amount: '12.01', merchant: 'SAMPLE KIOSK' }),
      ).resolves.toMatchObject({
        detail: { outcome: 'joined', transactionId: ticket.id },
      });
      await expect(
        asUser(world.user, async (ctx) =>
          entries.undoEntry(ctx, { transactionId: ticket.id, flow: 'add', version: ticket.version }),
        ),
      ).rejects.toMatchObject({ code: 'conflict', detail: { refusal: 'bank_message' } });
    });
  });
});
