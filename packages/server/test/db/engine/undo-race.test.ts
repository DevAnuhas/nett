/**
 * Review of D-070 (review-22): Undo racing other writes to the entry it voids.
 *
 * The first block fails today. Undo locks the transaction row and checks the entry's version, but
 * SMS ingest and statement import pick their candidate entries with a plain read and write later.
 * Undo voids the entry and holds its transaction open until the SMS or the statement has read the
 * entry as still pending and parked on Undo's row lock (or finished), then commits. Whatever the
 * order, the bank's record must never end up on a void entry: the SMS can never be ingested again
 * (its fingerprint is taken), and the statement must still reconcile.
 *
 * The second block holds today and pins the locking D-070 relies on: a count racing Undo, and two
 * Undos of one entry. The branch's own tests run nothing concurrently.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { IngestSmsInput, UndoEntryInput, UndoEntryResult } from '../../../src/contracts.ts';
import { addTransaction, entryVersion, recordCashCount, undoEntry } from '../../../src/entries.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { placeLockKey } from '../../../src/engine/places.ts';
import { importStatement } from '../../../src/imports.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { balanceOf, createBank, NOW, roleId } from './helpers.ts';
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
  const rows = await testSql()<{ n: number }[]>`
    select count(*)::integer as n from pg_locks
    where locktype = 'transactionid' and not granted and transactionid::text = ${xid}`;
  return rows[0]?.n ?? 0;
}

/** Transactions waiting for this wallet's cash-count lock. */
async function parkedOnCashLock(cashId: string): Promise<number> {
  const rows = await testSql()<{ n: number }[]>`
    select count(*)::integer as n from pg_locks
    where locktype = 'advisory' and not granted
      and ((classid::bigint << 32) | objid::bigint) = hashtextextended(${placeLockKey('cash_count', cashId)}, 0)`;
  return rows[0]?.n ?? 0;
}

/** One side of a race: `ready` once it wrote and holds its locks, `done` once it settled. */
interface Side {
  ready: boolean;
  done: boolean;
}

function side(): Side {
  return { ready: false, done: false };
}

/** Runs `fn`, flagging `done` however it ends. */
async function flagged<T>(flag: Side, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } finally {
    flag.done = true;
  }
}

/** Holds the caller's transaction open until `other` has parked on `parked()` or finished. */
async function holdUntilParked(other: Side, parked: () => Promise<number>, what: string): Promise<void> {
  await until(async () => other.done || (await parked()) > 0, what);
}

async function currentXid(ctx: Parameters<Parameters<typeof asUser>[1]>[0]): Promise<string> {
  const [row] = await ctx.tx<{ xid: string }[]>`select pg_current_xact_id()::text as xid`;
  return row?.xid ?? '';
}

/** Undo, written and held uncommitted until `other` has parked on its row lock or finished. */
async function undoHeldOpen(
  user: TestUser,
  ticket: UndoEntryInput,
  me: Side,
  other: Side,
): Promise<UndoEntryResult> {
  return asUser(
    user,
    async (ctx) => {
      const result = await undoEntry(ctx, ticket);
      const xid = await currentXid(ctx);
      me.ready = true;
      await holdUntilParked(other, async () => parkedOnXid(xid), 'the other side to park');
      return result;
    },
    { now: NOW },
  );
}

/** The bank's record (SMS or statement row) on a void entry, and void entries with cleared lines. */
async function bankRecordsOnVoid(user: TestUser): Promise<{ evidence: string[]; cleared: number }> {
  return asUser(user, async (ctx) => {
    const evidence = await ctx.tx<{ role: string }[]>`
      select e.role from nett.evidence e join nett.transactions t on t.id = e.transaction_id
      where t.state = 'void' and e.role in ('sms', 'statement_row') order by e.role`;
    const [cleared] = await ctx.tx<{ n: number }[]>`
      select count(*)::integer as n from nett.ledger_lines l join nett.transactions t on t.id = l.transaction_id
      where t.state = 'void' and (l.statement_row_id is not null or l.clear_state = 'cleared')`;
    return { evidence: evidence.map((e) => e.role), cleared: cleared?.n ?? 0 };
  });
}

async function balance(user: TestUser, accountId: string): Promise<number> {
  const { balance: minor } = await balanceOf(user, accountId);
  return minor;
}

/** A settled promise as a value: its result, or its error. */
function outcome(settled: PromiseSettledResult<unknown>): unknown {
  return settled.status === 'fulfilled' ? settled.value : settled.reason;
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

function novemberStatement(): Uint8Array {
  return statementFile({
    account: '8000000001',
    opening: OPENING,
    period: ['2026-11-01', '2026-11-30'],
    rows: [{ date: '2026-11-18', desc: 'PURCHASE SAMPLE CAFE', amount: -LUNCH }],
  });
}

async function importNovember(user: TestUser) {
  return asUser(
    user,
    async (ctx) =>
      importStatement(ctx, {
        fileName: 'nov.txt',
        bytes: novemberStatement(),
        mimeType: 'text/plain',
        via: 'test',
      }),
    { now: NOW },
  );
}

describe('undo racing the bank (review-22)', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  /** A Rs 850.00 lunch added on the test card, and its Undo ticket. */
  async function lunchOnCard(
    label: string,
  ): Promise<{ user: TestUser; bank: string; ticket: UndoEntryInput }> {
    const user = await createTestUser(label);
    users.push(user);
    const bank = await createBank(user, {
      name: 'Test card',
      aliases: [
        { kind: 'card_last4', value: '1234' },
        { kind: 'account_number', value: '8000000001' },
      ],
    });
    const ticket = await asUser(
      user,
      async (ctx) => {
        const detail = await addTransaction(ctx, {
          amount: { minor: LUNCH, currency: 'LKR' },
          direction: 'out',
          description: 'lunch',
          merchant: 'Sample Cafe',
          accountId: bank,
          date: '2026-11-17',
        });
        const version = await entryVersion(ctx, detail.id, 'add');
        return { transactionId: detail.id, flow: 'add' as const, version };
      },
      { now: NOW },
    );
    return { user, bank, ticket };
  }

  it('never leaves the bank SMS on the entry Undo voided while the SMS was joining it', async () => {
    const { user, bank, ticket } = await lunchOnCard('undo-race-sms');
    const undoSide = side();
    const smsSide = side();
    const undo = undoHeldOpen(user, ticket, undoSide, smsSide);
    await until(() => undoSide.ready, 'Undo to void the entry');
    const ingest = flagged(smsSide, async () =>
      asUser(user, async (ctx) => ingestSms(ctx, LUNCH_SMS), { now: NOW }),
    );
    await Promise.allSettled([undo, ingest]);
    // Either Undo won and the SMS posted the payment as its own entry, or the SMS won and Undo
    // refused: the card is down Rs 850.00 and the SMS sits on a live entry. Today the SMS joins
    // the void entry and the card shows nothing spent.
    expect({ onVoid: await bankRecordsOnVoid(user), card: await balance(user, bank) }).toStrictEqual({
      onVoid: { evidence: [], cleared: 0 },
      card: -LUNCH,
    });
  });

  it('never holds a correct statement because Undo voided an entry it was matching', async () => {
    const { user, bank, ticket } = await lunchOnCard('undo-race-statement');
    const undoSide = side();
    const importSide = side();
    const undo = undoHeldOpen(user, ticket, undoSide, importSide);
    await until(() => undoSide.ready, 'Undo to void the entry');
    const imported = flagged(importSide, async () => importNovember(user));
    const [, result] = await Promise.allSettled([undo, imported]);
    // The statement says the card closed at opening - Rs 850.00; so must the ledger. Today the
    // import matches the entry it read as pending, finds the ledger Rs 850.00 off once Undo
    // commits, and holds a correct statement as a closing mismatch with no suspects.
    expect({
      import: outcome(result),
      onVoid: await bankRecordsOnVoid(user),
      card: await balance(user, bank),
    }).toMatchObject({
      import: { status: 'reconciled' },
      onVoid: { evidence: [], cleared: 0 },
      card: OPENING - LUNCH,
    });
  });

  it('makes an Undo wait for an SMS joining its entry, then refuse it as matched to a bank message', async () => {
    const { user, bank, ticket } = await lunchOnCard('undo-race-sms-first');
    const smsSide = side();
    const undoSide = side();
    const ingest = asUser(
      user,
      async (ctx) => {
        const result = await ingestSms(ctx, LUNCH_SMS);
        const xid = await currentXid(ctx);
        smsSide.ready = true;
        await holdUntilParked(undoSide, async () => parkedOnXid(xid), 'Undo to park on the join');
        return result;
      },
      { now: NOW },
    );
    await until(() => smsSide.ready, 'the SMS to join the entry');
    const undo = flagged(undoSide, async () =>
      asUser(user, async (ctx) => undoEntry(ctx, ticket), { now: NOW }),
    );
    const [joined, undone] = await Promise.allSettled([ingest, undo]);
    expect({
      sms: outcome(joined),
      undo: outcome(undone),
      onVoid: await bankRecordsOnVoid(user),
      card: await balance(user, bank),
    }).toMatchObject({
      sms: { detail: { outcome: 'joined', transactionId: ticket.transactionId } },
      undo: { code: 'conflict', detail: { refusal: 'bank_message' } },
      onVoid: { evidence: [], cleared: 0 },
      card: -LUNCH,
    });
  });

  it('makes an Undo wait for a statement matching its entry, then refuse it as confirmed', async () => {
    const { user, bank, ticket } = await lunchOnCard('undo-race-statement-first');
    const importSide = side();
    const undoSide = side();
    const imported = asUser(
      user,
      async (ctx) => {
        const result = await importStatement(ctx, {
          fileName: 'nov.txt',
          bytes: novemberStatement(),
          mimeType: 'text/plain',
          via: 'test',
        });
        const xid = await currentXid(ctx);
        importSide.ready = true;
        await holdUntilParked(undoSide, async () => parkedOnXid(xid), 'Undo to park on the import');
        return result;
      },
      { now: NOW },
    );
    await until(() => importSide.ready, 'the statement to match the entry');
    const undo = flagged(undoSide, async () =>
      asUser(user, async (ctx) => undoEntry(ctx, ticket), { now: NOW }),
    );
    const [result, undone] = await Promise.allSettled([imported, undo]);
    expect({
      import: outcome(result),
      undo: outcome(undone),
      onVoid: await bankRecordsOnVoid(user),
      card: await balance(user, bank),
    }).toMatchObject({
      import: { status: 'reconciled' },
      undo: { code: 'conflict', detail: { refusal: 'statement' } },
      onVoid: { evidence: [], cleared: 0 },
      card: OPENING - LUNCH,
    });
  });

  it('matches the statement to the entry when nothing races (control for the test above)', async () => {
    const { user, bank } = await lunchOnCard('undo-race-control');
    await expect(importNovember(user)).resolves.toMatchObject({ status: 'reconciled' });
    expect({ onVoid: await bankRecordsOnVoid(user), card: await balance(user, bank) }).toStrictEqual({
      onVoid: { evidence: [], cleared: 0 },
      card: OPENING - LUNCH,
    });
  });
});

describe('undo racing a count or itself (review-22)', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  /** Rs 100,000.00 of cash, then a Rs 850.00 tea from it, and the tea's Undo ticket. */
  async function cashTea(label: string): Promise<{ user: TestUser; cash: string; ticket: UndoEntryInput }> {
    const user = await createTestUser(label);
    users.push(user);
    return asUser(
      user,
      async (ctx) => {
        const cash = await roleId(ctx, 'cash_wallet');
        await addTransaction(ctx, {
          amount: { minor: OPENING, currency: 'LKR' },
          direction: 'in',
          description: 'Cash gift',
          accountId: cash,
          incomeAccountId: await roleId(ctx, 'other_income'),
          date: '2026-12-01',
        });
        const detail = await addTransaction(ctx, {
          amount: { minor: LUNCH, currency: 'LKR' },
          direction: 'out',
          description: 'tea',
          date: '2026-12-01',
        });
        const version = await entryVersion(ctx, detail.id, 'add');
        return { user, cash, ticket: { transactionId: detail.id, flow: 'add' as const, version } };
      },
      { now: NOW },
    );
  }

  it('refuses Undo of a cash spend while a count that assumed it commits', async () => {
    const { user, cash, ticket } = await cashTea('undo-race-count');
    const countSide = side();
    const undoSide = side();
    const count = asUser(user, async (ctx) => {
      const result = await recordCashCount(ctx, { countedMinor: OPENING - LUNCH });
      countSide.ready = true;
      await holdUntilParked(undoSide, async () => parkedOnCashLock(cash), 'Undo to park');
      return result;
    });
    await until(() => countSide.ready, 'the count to write');
    const undo = flagged(undoSide, async () =>
      asUser(user, async (ctx) => undoEntry(ctx, ticket), { now: NOW }),
    );
    const [counted, undone] = await Promise.allSettled([count, undo]);
    expect({ count: outcome(counted), undo: outcome(undone), cash: await balance(user, cash) }).toMatchObject(
      {
        count: { gap: { minor: 0 } },
        undo: { code: 'conflict', detail: { refusal: 'counted_since' } },
        cash: OPENING - LUNCH,
      },
    );
  });

  it('lets a count that waited on Undo see the spend gone, so its gap is right', async () => {
    const { user, cash, ticket } = await cashTea('undo-race-count-after');
    const undoSide = side();
    const countSide = side();
    const undo = asUser(
      user,
      async (ctx) => {
        const result = await undoEntry(ctx, ticket);
        undoSide.ready = true;
        await holdUntilParked(countSide, async () => parkedOnCashLock(cash), 'the count to park');
        return result;
      },
      { now: NOW },
    );
    await until(() => undoSide.ready, 'Undo to void the entry');
    const count = flagged(countSide, async () =>
      asUser(user, async (ctx) => recordCashCount(ctx, { countedMinor: OPENING - LUNCH })),
    );
    const [, counted] = await Promise.all([undo, count]);
    // The tea is void, so the wallet should hold the whole gift: Rs 850.00 is missing.
    expect({ expected: counted.expected.minor, gap: counted.gap.minor }).toStrictEqual({
      expected: OPENING,
      gap: LUNCH,
    });
    await expect(balance(user, cash)).resolves.toBe(OPENING - LUNCH);
  });

  it('voids once when two Undos of the same entry race; the second says it is already undone', async () => {
    const { user, ticket } = await cashTea('undo-race-twice');
    const firstSide = side();
    const secondSide = side();
    const first = undoHeldOpen(user, ticket, firstSide, secondSide);
    await until(() => firstSide.ready, 'the first Undo to void');
    const second = flagged(secondSide, async () =>
      asUser(user, async (ctx) => undoEntry(ctx, ticket), { now: NOW }),
    );
    await expect(Promise.all([first, second])).resolves.toStrictEqual([
      { transactionId: ticket.transactionId, voided: true },
      { transactionId: ticket.transactionId, voided: false },
    ]);
  });
});
