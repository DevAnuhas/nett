/**
 * Review of the candidate lock in loadPendingLines (review-24): lock order against answering, and
 * across places.
 *
 * Since 650512e an SMS join and a statement import lock every candidate's transaction row
 * (`for update of t`, in id order) when they read them, and keep the locks to commit. Answering a
 * question locks the question first and then writes its transaction; an SMS join and an import
 * write the transaction first and then its questions (group keys, auto-resolve).
 *
 * 1. New with 650512e (passes at 5ccf49c): the SMS now holds an early candidate while it waits on
 *    a later one (an Undo, an edit, an import holding it). An answer about the early candidate
 *    parks on it meanwhile; when the SMS goes on it parks on the answer's question: a deadlock, and
 *    Postgres aborts the SMS. The Shortcut does not retry, so that bank alert is lost for good.
 * 2. The same inversion on the import side. It deadlocks at 5ccf49c too (the import held the
 *    matched entry while it wrote): pre-existing, and the user can import again.
 * 3. New with 650512e (passes at 5ccf49c): an import locks every entry on Unassigned payment, of any
 *    date, and an SMS locks those in its window. A card's SMS then waits for the whole import of
 *    another account; behind a long one, past the 15 s statement_timeout, the SMS is a 500 and lost.
 *
 * Deterministic: each side is held open and synced on pg_locks (as undo-race.test.ts does), and in
 * 1 and 2 the answer is left parked past deadlock_timeout before the SMS or import resumes, so
 * Postgres picks the SMS or import as the one to abort.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { IngestSmsInput, UndoEntryInput } from '../../../src/contracts.ts';
import { addTransaction, attachReceipt, entryVersion, undoEntry } from '../../../src/entries.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { importStatement } from '../../../src/imports.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { answerQuestion } from '../../../src/review.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, createPlace, NOW, placeId } from './helpers.ts';
import { sms, statementFile, testBank } from './testbank.ts';

const LUNCH = 85_000;
const OPENING = 10_000_000;

async function until(check: () => Promise<boolean> | boolean, what: string): Promise<void> {
  await vi.waitFor(
    async () => {
      if (!(await check())) throw new Error(`waiting for ${what}`);
    },
    { timeout: 10_000, interval: 10 },
  );
}

/** Transactions waiting on this one (its row locks). */
async function parkedOnXid(xid: string): Promise<number> {
  if (xid === '') return 0;
  const rows = await testSql()<{ n: number }[]>`
    select count(*)::integer as n from pg_locks
    where locktype = 'transactionid' and not granted and transactionid::text = ${xid}`;
  return rows[0]?.n ?? 0;
}

/** Past the server's deadlock_timeout: a waiter's one deadlock check has run and found no cycle. */
async function pastDeadlockCheck(): Promise<void> {
  await testSql()`select pg_sleep(extract(epoch from current_setting('deadlock_timeout')::interval) + 0.5)`;
}

type Ctx = Parameters<Parameters<typeof asUser>[1]>[0];

async function currentXid(ctx: Ctx): Promise<string> {
  const [row] = await ctx.tx<{ xid: string }[]>`select pg_current_xact_id()::text as xid`;
  return row?.xid ?? '';
}

/** One side of a race: its transaction id once it has one, whether it holds its locks, and whether it settled. */
interface Side {
  xid: string;
  ready: boolean;
  done: boolean;
}

function side(): Side {
  return { xid: '', ready: false, done: false };
}

/** Runs `fn` as the user in its own transaction, recording the xid first and `done` however it ends. */
async function run<T>(user: TestUser, me: Side, fn: (ctx: Ctx) => Promise<T>): Promise<T> {
  try {
    return await asUser(
      user,
      async (ctx) => {
        me.xid = await currentXid(ctx);
        return fn(ctx);
      },
      { now: NOW },
    );
  } finally {
    me.done = true;
  }
}

/** Until `s` holds its locks (or has settled anyway). */
async function readyOrDone(s: Side, what: string): Promise<void> {
  await until(() => s.ready || s.done, what);
}

/** Until `other` has settled or parked on `me`'s row locks; whether it parked. */
async function parkedOrDone(me: Side, other: Side, what: string): Promise<boolean> {
  let parked = false;
  await until(async () => {
    if (other.done) return true;
    parked = (await parkedOnXid(me.xid)) > 0;
    return parked;
  }, what);
  return parked;
}

/** A settled promise as a value: its result, or its error's message and SQLSTATE. */
function outcome(settled: PromiseSettledResult<unknown>): unknown {
  if (settled.status === 'fulfilled') return settled.value;
  const error: unknown = settled.reason;
  if (!(error instanceof Error)) return error;
  const code: unknown = Reflect.get(error, 'code');
  return { error: error.message, code: code ?? null };
}

/** An Undo of `ticket`, holding its row lock until `release()` says so; `me.ready` once it voided. */
function heldUndo(
  user: TestUser,
  ticket: UndoEntryInput,
): { me: Side; release: () => void; done: Promise<unknown> } {
  const me = side();
  let released = false;
  const done = run(user, me, async (ctx) => {
    const result = await undoEntry(ctx, ticket);
    me.ready = true;
    await until(() => released, 'the test to let the Undo commit');
    return result;
  });
  return {
    me,
    done,
    release: () => {
      released = true;
    },
  };
}

const LUNCH_SMS: IngestSmsInput = {
  text: sms({
    type: 'purchase',
    card: '1234',
    amount: '850.00',
    ccy: 'LKR',
    merchant: 'SAMPLE CAFE',
    at: '2026-11-17T14:34:00+05:30',
  }),
  sender: 'TESTBANK',
  receivedAt: '2026-11-17T14:36:02+05:30',
  via: 'test',
};

function novemberStatement(rows: { date: string; desc: string; amount: number }[]): Uint8Array {
  return statementFile({
    account: '8000000001',
    opening: OPENING,
    period: ['2026-11-01', '2026-11-30'],
    rows,
  });
}

describe('the candidate lock against answering (review-24)', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  /**
   * A Rs 850.00 lunch added on the test card with no merchant and no category (so it has an open
   * "what was it?" question, keyed by its description), and a later-id spend on the same card and
   * day (another candidate, locked after the lunch), with its Undo ticket.
   */
  async function lunchAndAnother(
    label: string,
  ): Promise<{ user: TestUser; lunch: string; question: string; later: UndoEntryInput; eatingOut: string }> {
    const user = await createTestUser(label);
    users.push(user);
    const bank = await createBank(user, {
      name: 'Test card',
      aliases: [
        { kind: 'card_last4', value: '1234' },
        { kind: 'account_number', value: '8000000001' },
      ],
    });
    return asUser(
      user,
      async (ctx) => {
        const lunch = await addTransaction(ctx, {
          amount: { minor: LUNCH, currency: 'LKR' },
          direction: 'out',
          description: 'lunch',
          accountId: bank,
          date: '2026-11-17',
        });
        const [q] = await ctx.tx<{ id: string }[]>`
          select id from nett.questions where transaction_id = ${lunch.id} and status = 'open'`;
        if (q === undefined) throw new Error('the lunch has no open question');
        const groceries = await placeId(ctx, 'Groceries');
        // Candidates are locked in id order: add spends until one sorts after the lunch (half do).
        let later = '';
        while (later < lunch.id) {
          // oxlint-disable-next-line no-await-in-loop -- one at a time, until one sorts after the lunch
          const spend = await addTransaction(ctx, {
            amount: { minor: 1_200_000, currency: 'LKR' },
            direction: 'out',
            description: 'groceries',
            accountId: bank,
            categoryId: groceries,
            date: '2026-11-17',
          });
          later = spend.id;
        }
        return {
          user,
          lunch: lunch.id,
          question: q.id,
          later: {
            transactionId: later,
            flow: 'add' as const,
            version: await entryVersion(ctx, later, 'add'),
          },
          eatingOut: await placeId(ctx, 'Eating out'),
        };
      },
      { now: NOW },
    );
  }

  /**
   * Holds the later spend with an Undo, starts `writer` (which locks the lunch, then parks on the
   * Undo), answers the lunch's question (which parks on the writer), waits out the answer's
   * deadlock check, then lets the Undo commit. The writer's and the answer's outcomes.
   */
  async function answerWhileParked(
    setup: Awaited<ReturnType<typeof lunchAndAnother>>,
    writer: (ctx: Ctx) => Promise<unknown>,
  ): Promise<{ writer: unknown; answer: unknown }> {
    const { user, question, later, eatingOut } = setup;
    const undo = heldUndo(user, later);
    await readyOrDone(undo.me, 'the Undo to void the later spend');
    const writerSide = side();
    const written = run(user, writerSide, writer);
    await until(
      async () => writerSide.done || (await parkedOnXid(undo.me.xid)) > 0,
      'the writer to park on the Undo',
    );
    const answerSide = side();
    const answered = run(user, answerSide, async (ctx) =>
      answerQuestion(ctx, {
        questionId: question,
        answer: { custom: { type: 'categorize', categoryId: eatingOut }, saveAsRule: false },
      }),
    );
    await until(
      async () => answerSide.done || (await parkedOnXid(writerSide.xid)) > 0,
      'the answer to park on the writer',
    );
    await pastDeadlockCheck();
    undo.release();
    const [w, a] = await Promise.allSettled([written, answered, undo.done]);
    return { writer: outcome(w), answer: outcome(a) };
  }

  it('never aborts the bank SMS when the user answers the entry it is joining', async () => {
    const setup = await lunchAndAnother('lock-order-sms');
    const result = await answerWhileParked(setup, async (ctx) => ingestSms(ctx, LUNCH_SMS));
    // Either order is fine (the SMS joins the lunch, the answer files it), but neither is aborted.
    // Today Postgres aborts the SMS with "deadlock detected" (40P01): a 500, and the alert is lost.
    expect(result).toMatchObject({
      writer: { status: 'accepted', detail: { outcome: 'joined', transactionId: setup.lunch } },
      answer: { questionId: setup.question, transactionId: setup.lunch },
    });
  });

  it('never aborts a statement import when the user answers an entry it is matching', async () => {
    const setup = await lunchAndAnother('lock-order-import');
    const result = await answerWhileParked(setup, async (ctx) =>
      importStatement(ctx, {
        fileName: 'nov.txt',
        bytes: novemberStatement([{ date: '2026-11-18', desc: 'PURCHASE SAMPLE CAFE', amount: -LUNCH }]),
        mimeType: 'text/plain',
        via: 'test',
      }),
    );
    // Today the import is aborted with "deadlock detected" (40P01). Pre-existing (5ccf49c too).
    expect(result).toMatchObject({
      writer: { status: 'reconciled' },
      answer: { questionId: setup.question, transactionId: setup.lunch },
    });
  });
});

describe('the candidate lock across places (review-24)', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  it('never makes a card SMS wait for a statement import of another account', async () => {
    const user = await createTestUser('lock-order-places');
    users.push(user);
    await createBank(user, {
      name: 'Test account',
      aliases: [{ kind: 'account_number', value: '8000000001' }],
    });
    await createBank(user, {
      name: 'Test card',
      kind: 'credit_card',
      aliases: [{ kind: 'card_last4', value: '1234' }],
    });
    // A receipt photo with no card picked waits on Unassigned payment for its SMS or statement row.
    await asUser(
      user,
      async (ctx) =>
        attachReceipt(ctx, {
          bytes: new Uint8Array([1, 2, 3]),
          mimeType: 'image/jpeg',
          via: 'web',
          extracted: {
            merchant: 'Sample Bakery',
            date: '2026-11-17',
            total: { minor: 300_000, currency: 'LKR' },
          },
        }),
      { now: NOW },
    );
    const importSide = side();
    const smsSide = side();
    let smsWaited = false;
    // The account's statement (nothing on it is the card's or the receipt's), held open once written.
    const imported = run(user, importSide, async (ctx) => {
      const result = await importStatement(ctx, {
        fileName: 'nov.txt',
        bytes: novemberStatement([{ date: '2026-11-18', desc: 'PURCHASE SAMPLE GROCER', amount: -50_000 }]),
        mimeType: 'text/plain',
        via: 'test',
      });
      importSide.ready = true;
      smsWaited = await parkedOrDone(importSide, smsSide, 'the SMS to finish or park on the import');
      return result;
    });
    await readyOrDone(importSide, 'the import to write');
    // A card purchase, Rs 850.00 at a cafe: nothing to do with the account or the receipt.
    const ingest = run(user, smsSide, async (ctx) => ingestSms(ctx, LUNCH_SMS));
    const [result, ingested] = await Promise.allSettled([imported, ingest]);
    // Today the SMS locks the receipt (a candidate it could join), which the import of the other
    // account locked first (every Unassigned entry, any date), and waits for that whole import.
    expect({ import: outcome(result), sms: outcome(ingested), smsWaited }).toMatchObject({
      import: { status: 'reconciled' },
      sms: { status: 'accepted', detail: { outcome: 'estimated' } },
      smsWaited: false,
    });
  });
});

describe('undo of a settlement Add made (review-24)', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('voids it with Add’s reason under the version Add issued', async () => {
    const user = await createTestUser('undo-add-settlement');
    users.push(user);
    const ama = await createPlace(user, 'person', 'Ama');
    const ticket = await asUser(
      user,
      async (ctx) => {
        const detail = await addTransaction(ctx, {
          amount: { minor: 5000, currency: 'LKR' },
          direction: 'out',
          description: 'ticket',
          personId: ama,
          date: '2026-12-01',
        });
        return {
          kind: detail.kind,
          transactionId: detail.id,
          flow: 'add' as const,
          version: await entryVersion(ctx, detail.id, 'add'),
        };
      },
      { now: NOW },
    );
    const { kind, ...undo } = ticket;
    const result = await asUser(user, async (ctx) => undoEntry(ctx, undo), { now: NOW });
    const [row] = await asUser(
      user,
      async (ctx) =>
        ctx.tx<{ state: string; void_reason: string | null }[]>`
          select state, void_reason from nett.transactions where id = ${undo.transactionId}`,
    );
    expect({ kind, result, row }).toStrictEqual({
      kind: 'settlement',
      result: { transactionId: undo.transactionId, voided: true },
      row: { state: 'void', void_reason: 'added by mistake' },
    });
  });
});
