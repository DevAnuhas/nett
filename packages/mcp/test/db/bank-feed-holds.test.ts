/**
 * Bank feed holds people can see and get past, on real Postgres (D-128): a posting without a
 * description, held messages leaving and coming back to the queue, and a savings move the feed
 * already has. Each test makes its own owner. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { accounts, entries, planning, review } from '@nett/server';
import { neverPostedQuestion } from '@nett/core/questions/drafts.ts';
import type { QuestionOption } from '@nett/core/types.ts';
import type { Ctx } from '@nett/server/db.ts';
import { placeLockKey } from '@nett/server/engine/places.ts';
import { persistQuestion } from '@nett/server/questions-store.ts';
import { asUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import {
  ACCOUNT,
  booked,
  feedKit,
  nextCapture,
  NOW,
  statementFile,
  swapParsersForTests,
  testBank,
} from './feed-kit.ts';
import type { FeedWorld } from './feed-kit.ts';
import { call } from './mcp-kit.ts';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });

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

/** The SMS originals a payment has as its evidence. */
async function smsOriginals(world: FeedWorld, transactionId: string): Promise<string[]> {
  const rows = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ original_id: string }[]>`
      select original_id from nett.evidence where transaction_id = ${transactionId} and role = 'sms'`,
  );
  return rows.map((row) => row.original_id);
}

async function until(check: () => Promise<boolean> | boolean, what: string): Promise<void> {
  await vi.waitFor(
    async () => {
      if (!(await check())) throw new Error(`waiting for ${what}`);
    },
    { timeout: 10_000, interval: 20 },
  );
}

/** Another request holding an account's posting lock (D-070) until `release()`. */
function holdPostingLock(accountId: string) {
  let held = false;
  let released = false;
  const done = testSql().begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended(${placeLockKey('import', accountId)}, 0))`;
    held = true;
    await until(() => released, 'the test to let the posting lock go');
  });
  return {
    done,
    held: () => held,
    release: () => {
      released = true;
    },
  };
}

/** Runs `fn` as the owner, saying which backend runs it and whether it has ended. */
function tracked<T>(world: FeedWorld, fn: (ctx: Ctx) => Promise<T>) {
  let pid = 0;
  let ended = false;
  const done = asUser(
    world.user,
    async (ctx) => {
      const [self] = await ctx.tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      pid = self?.pid ?? -1;
      try {
        return await fn(ctx);
      } finally {
        ended = true;
      }
    },
    { now: NOW },
  );
  return { done, pid: () => pid, ended: () => ended };
}

/** Until the request waits on an advisory lock, or ends without waiting; whether it waited. */
async function parkedOnAdvisoryLock(request: { pid: () => number; ended: () => boolean }): Promise<boolean> {
  let parked = false;
  await until(async () => {
    if (request.ended()) return true;
    const [row] = await testSql()<{ n: number }[]>`
      select count(*)::int as n from pg_locks
      where pid = ${request.pid()}::int and locktype = 'advisory' and not granted`;
    parked = (row?.n ?? 0) > 0;
    return parked;
  }, 'the answer to wait on the posting lock');
  return parked;
}

/** What an agent sees of a write: the error's code and refusal, or done. */
function toolOutcome(result: { isError: boolean; text: string }): string {
  return result.isError ? result.text.slice(0, result.text.indexOf(')') + 1) : 'done';
}

/** The open never-posted question about a payment, and its "It's the … row" option. */
async function duplicateQuestion(world: FeedWorld, transactionId: string) {
  const [question] = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ id: string; options: QuestionOption[]; context: Record<string, unknown> }[]>`
      select id, options, context from nett.questions
      where kind = 'never_posted' and status = 'open' and transaction_id = ${transactionId}`,
  );
  const duplicate = question?.options.find(
    (option) => option.action.type === 'void' && option.action.reason === 'duplicate',
  );
  if (question === undefined || duplicate === undefined) {
    throw new Error('no never-posted duplicate question');
  }
  return { id: question.id, optionId: duplicate.id, keptId: question.context.duplicateOfTransactionId };
}

async function answerDuplicate(world: FeedWorld, asked: { id: string; optionId: string }, now = NOW) {
  return asUser(
    world.user,
    async (ctx) => review.answerQuestion(ctx, { questionId: asked.id, answer: { optionId: asked.optionId } }),
    {
      now,
    },
  );
}

/** Where a message stands: its status, the payment it settled into, and whether the queue holds it. */
async function messageState(world: FeedWorld, originalId: unknown) {
  const [row] = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ status: string; settled_by: string | null; error: string | null }[]>`
      select status::text, parse->>'settledBy' as settled_by, parse->>'error' as error
      from nett.originals where id = ${String(originalId)}`,
  );
  return row;
}

/** The audit rows about a message, oldest first: action and detail. */
async function messageAudits(world: FeedWorld, originalId: unknown) {
  const rows = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ action: string; target_type: string; detail: unknown }[]>`
      select action, target_type, detail from nett.audit_log
      where action like 'message.%' and target_id = ${String(originalId)} order by id`,
  );
  return [...rows];
}

async function duplicateLinks(world: FeedWorld, from: string): Promise<string[]> {
  const rows = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ to_id: string }[]>`
      select to_transaction_id as to_id from nett.transaction_links
      where kind = 'duplicate_of' and from_transaction_id = ${from}`,
  );
  return rows.map((row) => row.to_id);
}

/**
 * After a payment was voided as a duplicate of `keptId`: its state and link, which of the two lists
 * the message as its SMS, where the message stands and what was audited about it.
 */
async function afterDuplicate(world: FeedWorld, voided: string, keptId: string, originalId: unknown) {
  return {
    voided: await transactionState(world, voided),
    duplicateOf: await duplicateLinks(world, voided),
    smsOnVoided: await smsOriginals(world, voided),
    smsOnKept: await smsOriginals(world, keptId),
    message: await messageState(world, originalId),
    audits: await messageAudits(world, originalId),
  };
}

async function transactionState(world: FeedWorld, transactionId: string): Promise<string | undefined> {
  const [row] = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ state: string }[]>`
      select state::text from nett.transactions where id = ${transactionId}`,
  );
  return row?.state;
}

/** The review queue's held bank messages on another day than NOW. */
async function heldOn(world: FeedWorld, now: Date): Promise<unknown> {
  const queue = await asUser(world.user, async (ctx) => review.getReviewQueue(ctx), { now });
  return queue.heldMessages ?? [];
}

function originalIdsOf(held: unknown): unknown[] {
  if (!Array.isArray(held)) return [];
  return held.map((message: unknown) => {
    const id: unknown =
      typeof message === 'object' && message !== null ? Reflect.get(message, 'originalId') : null;
    return id;
  });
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
  const { workspace, feed, add, ingestSms, observedMovements, salaried, heldMessages, importFile } =
    feedKit(users);

  /** A cafe purchase SMS held over the feed's tipped booking of it (Rs 10.80). */
  async function heldCafe() {
    const world = await workspace();
    await feed(world, {
      ...world.batch,
      rows: [booked({ amount: LKR(-1080), description: 'Sample cafe' })],
    });
    const sms = await ingestSms(world, { type: 'purchase', amount: '10.00', merchant: 'SAMPLE CAFE' });
    expect(sms.detail).toMatchObject({ outcome: 'unrouted' });
    return { world, originalId: sms.detail?.originalId };
  }

  /** A held cafe message settled into the person's own add, with that add's Undo ticket. */
  async function settledByAdd() {
    const { world, originalId } = await heldCafe();
    const ticket = await asUser(
      world.user,
      async (ctx) => {
        const added = await entries.addTransaction(ctx, {
          accountId: world.bankId,
          description: 'Sample cafe',
          amount: LKR(1000),
          direction: 'out',
          date: '2026-12-03',
          confirmNotDuplicate: true,
        });
        return { id: added.id, version: await entries.entryVersion(ctx, added.id, 'add') };
      },
      { now: NOW },
    );
    await expect(smsOriginals(world, ticket.id)).resolves.toStrictEqual([originalId]);
    await expect(heldMessages(world)).resolves.toStrictEqual([]);
    return { world, originalId, ticket };
  }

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

  /**
   * A cafe message settled into the person's add, the same payment added again (the one kept), and
   * the never-posted question asking whether the first is a duplicate of it. No import asks this
   * today: a kept row that is exactly the message would have matched the voided entry. The answer
   * must still move it, so the question is written as an import writes it.
   */
  async function duplicateOfExactPayment() {
    const { world, originalId, ticket } = await settledByAdd();
    // The same cafe payment, added again: the one the person keeps.
    const kept = await add(world, {
      description: 'Sample cafe',
      amount: LKR(1000),
      confirmNotDuplicate: true,
    });
    await asUser(
      world.user,
      async (ctx) =>
        persistQuestion(
          ctx,
          neverPostedQuestion({
            env: { thresholdMajor: 1_000_000 },
            transactionId: ticket.id,
            placeName: 'Sample bank',
            facts: {
              amount: LKR(1000),
              direction: 'out',
              date: '2026-12-03',
              counterparty: 'Sample cafe',
              preposition: 'at',
            },
            probableRow: { transactionId: kept.id, amount: LKR(1000), date: '2026-12-03' },
          }),
        ),
      { now: NOW },
    );
    return { world, originalId, ticket, kept, asked: await duplicateQuestion(world, ticket.id) };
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

    it('moves the message to the kept payment when the voided one was its duplicate and the kept one is exactly it', async () => {
      const { world, originalId, ticket, kept, asked } = await duplicateOfExactPayment();
      expect(asked.keptId).toBe(kept.id);
      await answerDuplicate(world, asked);
      await expect(afterDuplicate(world, ticket.id, kept.id, originalId)).resolves.toStrictEqual({
        voided: 'void',
        duplicateOf: [kept.id],
        smsOnVoided: [],
        smsOnKept: [originalId],
        message: { status: 'parsed', settled_by: kept.id, error: null },
        audits: [
          {
            action: 'message.moved',
            target_type: 'original',
            detail: { fromTransactionId: ticket.id, transactionId: kept.id },
          },
        ],
      });
      await expect(heldMessages(world)).resolves.toStrictEqual([]);
    });

    it('takes the account posting lock before voiding a duplicate whose message may move (D-070)', async () => {
      const { world, originalId, ticket, kept, asked } = await duplicateOfExactPayment();
      const posting = holdPostingLock(world.bankId);
      await until(posting.held, 'the posting lock to be held');
      const answering = tracked(world, async (ctx) =>
        review.answerQuestion(ctx, { questionId: asked.id, answer: { optionId: asked.optionId } }),
      );
      let parked = false;
      try {
        parked = await parkedOnAdvisoryLock(answering);
      } finally {
        posting.release();
      }
      await Promise.all([posting.done, answering.done]);
      expect(parked).toBe(true);
      await expect(smsOriginals(world, kept.id)).resolves.toStrictEqual([originalId]);
      await expect(transactionState(world, ticket.id)).resolves.toBe('void');
    });

    it('holds the message again when the kept payment of a duplicate is not exactly it', async () => {
      const { world, originalId, ticket } = await settledByAdd();
      // The statement books the feed's tipped 10.80 and a 12.00 at the cafe: the person says the
      // 10.00 they added is the 12.00 row. A 10.00 message is not a 12.00 payment.
      const statement = statementFile({
        account: ACCOUNT,
        opening: 100_000,
        period: ['2026-12-01', '2026-12-15'],
        rows: [
          { date: '2026-12-04', desc: 'PURCHASE SAMPLE CAFE', amount: -1080 },
          { date: '2026-12-04', desc: 'PURCHASE SAMPLE CAFE', amount: -1200 },
        ],
      });
      const later = new Date('2026-12-20T09:00:00Z');
      await expect(importFile(world, 'cafe.txt', statement, { now: later })).resolves.toMatchObject({
        status: 'reconciled',
      });
      const asked = await duplicateQuestion(world, ticket.id);
      await answerDuplicate(world, asked, later);
      const keptId = String(asked.keptId);
      await expect(afterDuplicate(world, ticket.id, keptId, originalId)).resolves.toStrictEqual({
        voided: 'void',
        duplicateOf: [keptId],
        smsOnVoided: [],
        smsOnKept: [],
        message: { status: 'unrouted', settled_by: null, error: 'bank_feed_overlap' },
        audits: [
          { action: 'message.held_again', target_type: 'original', detail: { transactionId: ticket.id } },
        ],
      });
      await expect(heldOn(world, later).then(originalIdsOf)).resolves.toStrictEqual([originalId]);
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
