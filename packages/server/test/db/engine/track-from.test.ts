/**
 * The first day nett counts (profiles.track_from) against Postgres: statement rows and SMS before
 * it are left out, the statement opens with the running balance at the end of the day before and
 * still reconciles to the cent, and nothing before it is ever asked about. Each test owns its user.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { updateProfile } from '../../../src/access.ts';
import { addTransaction } from '../../../src/entries.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { getImportStatus } from '../../../src/imports.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { NOW } from './helpers.ts';
import { sms, testBank } from './testbank.ts';
import type { FileRow } from './testbank.ts';
import { groupUser, importRows, OPENING } from './groups-kit.ts';

const START = '2026-11-01';

/** October and November on one statement: two rows before the start, three after. */
const SPANNING: FileRow[] = [
  { date: '2026-10-20', desc: 'PURCHASE SAMPLE OLD SHOP', amount: -120_000 },
  { date: '2026-10-31', desc: 'PURCHASE SAMPLE EVE CAFE', amount: -30_000 },
  // Bought on 31 Oct, posted on 2 Nov: after the start on the statement, before it as a purchase.
  { date: '2026-11-02', valueDate: '2026-10-31', desc: 'PURCHASE SAMPLE LATE POST', amount: -45_000 },
  { date: '2026-11-05', desc: 'PURCHASE SAMPLE NEW SHOP', amount: -80_000 },
  { date: '2026-11-20', desc: 'PURCHASE SAMPLE NEW SHOP', amount: -20_000 },
];
const BALANCE_ON_31_OCT = OPENING - 150_000;

interface Ledger {
  rows: string[];
  questionsAbout: string[];
  opening: { amount: number; on: string } | null;
  balance: number;
}

/** What the ledger holds for the test bank: imported rows, what is asked about, the opening, the balance. */
async function ledgerOf(user: TestUser): Promise<Ledger> {
  return asUser(user, async (ctx) => {
    const rows = await ctx.tx<{ description: string }[]>`
      select description from nett.statement_rows order by txn_date, seq`;
    const asked = await ctx.tx<{ purchase_date: string }[]>`
      select t.purchase_date::text as purchase_date from nett.questions q join nett.transactions t on t.id = q.transaction_id
      order by t.purchase_date`;
    // The opening: the bank-side line of the transaction against Opening balances, and its clear date.
    const [opening] = await ctx.tx<{ amount: string; on: string }[]>`
      select l.amount_minor::text as amount, l.cleared_on::text as on
      from nett.ledger_lines l join nett.accounts a on a.id = l.account_id
      where a.kind = 'bank' and exists (
        select 1 from nett.ledger_lines o join nett.accounts oa on oa.id = o.account_id
        where o.transaction_id = l.transaction_id and oa.system_role = 'opening_balances')`;
    const [bank] = await ctx.tx<{ balance: string }[]>`
      select coalesce(sum(l.amount_minor), 0)::text as balance
      from nett.ledger_lines l join nett.accounts a on a.id = l.account_id where a.kind = 'bank'`;
    return {
      rows: rows.map((r) => r.description.replaceAll(/\s+/gu, ' ')),
      questionsAbout: asked.map((q) => q.purchase_date),
      opening: opening === undefined ? null : { amount: Number(opening.amount), on: opening.on },
      balance: Number(bank?.balance),
    };
  });
}

async function startFrom(user: TestUser, trackFrom: string): Promise<void> {
  await asUser(user, async (ctx) => updateProfile(ctx, { trackFrom }), { now: NOW });
}

async function smsOn(user: TestUser, at: string, merchant: string) {
  return asUser(
    user,
    async (ctx) =>
      ingestSms(ctx, {
        text: sms({ type: 'purchase', card: '1234', amount: '500.00', ccy: 'LKR', merchant, at }),
        sender: 'TESTBANK',
        receivedAt: at,
        via: 'test',
      }),
    { now: NOW },
  );
}

async function storedSms(user: TestUser): Promise<number> {
  return asUser(user, async (ctx) => {
    const [row] = await ctx.tx<
      { n: number }[]
    >`select count(*)::int as n from nett.originals where kind = 'sms'`;
    return row?.n ?? 0;
  });
}

describe('track from', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<TestUser> {
    const { user } = await groupUser(label);
    users.push(user);
    await startFrom(user, START);
    return user;
  }

  it('imports from the start: earlier rows left out, opening the day before, exact, nothing earlier asked', async () => {
    const user = await setup('track-span');
    const result = await importRows(user, SPANNING, { period: ['2026-10-01', '2026-11-30'] });
    expect({
      status: result.status,
      beforeStart: result.summary?.beforeStart,
      difference: result.difference,
      ledger: await ledgerOf(user),
    }).toStrictEqual({
      status: 'reconciled',
      beforeStart: 2,
      difference: { minor: 0, currency: 'LKR' },
      ledger: {
        rows: ['PURCHASE SAMPLE LATE POST', 'PURCHASE SAMPLE NEW SHOP', 'PURCHASE SAMPLE NEW SHOP'],
        // The late-posted October purchase is filed without a question; November's are asked.
        questionsAbout: ['2026-11-05', '2026-11-20'],
        opening: { amount: BALANCE_ON_31_OCT, on: '2026-10-31' },
        balance: OPENING - 295_000,
      },
    });
  });

  it('holds a statement that ends before the start, importing nothing', async () => {
    const user = await setup('track-before');
    const result = await importRows(user, SPANNING.slice(0, 2), { period: ['2026-10-01', '2026-10-31'] });
    expect({
      status: result.status,
      reason: result.heldReason,
      ledger: await ledgerOf(user),
    }).toStrictEqual({
      status: 'held',
      reason: {
        kind: 'before_track_from',
        message:
          'This statement ends on 2026-10-31, before nett starts counting (2026-11-01). Nothing was imported.',
        trackFrom: START,
        lastRowDate: '2026-10-31',
      },
      ledger: { rows: [], questionsAbout: [], opening: null, balance: 0 },
    });
  });

  it('never stores an SMS about a day before the start, and records the ones from it', async () => {
    const user = await setup('track-sms');
    const before = await smsOn(user, '2026-10-31T21:00:00+05:30', 'SAMPLE EVE CAFE');
    const after = await smsOn(user, '2026-11-01T09:00:00+05:30', 'SAMPLE MORNING CAFE');
    expect({
      before: [before.status, before.detail?.outcome],
      after: [after.status, after.detail?.outcome],
      stored: await storedSms(user),
    }).toStrictEqual({
      before: ['dropped', 'before_start'],
      after: ['accepted', 'estimated'],
      stored: 1,
    });
  });

  it('continues with the next statement as usual: its opening is the verified balance', async () => {
    const user = await setup('track-next');
    await importRows(user, SPANNING, { period: ['2026-10-01', '2026-11-30'] });
    const december = await importRows(
      user,
      [{ date: '2026-12-01', desc: 'PURCHASE SAMPLE NEW SHOP', amount: -10_000 }],
      { period: ['2026-12-01', '2026-12-31'], opening: OPENING - 295_000 },
    );
    expect([december.status, december.difference?.minor]).toStrictEqual(['reconciled', 0]);
  });

  it('a later start date moves nothing already recorded; it applies to what arrives next', async () => {
    const user = await setup('track-edit');
    await importRows(user, SPANNING, { period: ['2026-10-01', '2026-11-30'] });
    const recorded = await ledgerOf(user);
    await startFrom(user, '2026-11-15');
    const late = await smsOn(user, '2026-11-10T09:00:00+05:30', 'SAMPLE MID CAFE');
    const status = await asUser(user, async (ctx) => getImportStatus(ctx));
    expect([await ledgerOf(user), late.detail?.outcome, status.trackFrom]).toStrictEqual([
      recorded,
      'before_start',
      '2026-11-15',
    ]);
  });

  it('files a manual entry before the start without asking about it', async () => {
    const user = await setup('track-manual');
    await asUser(
      user,
      async (ctx) =>
        addTransaction(ctx, {
          amount: { minor: 50_000, currency: 'LKR' },
          direction: 'out',
          description: 'Cash before the start',
          date: '2026-10-25',
        }),
      { now: NOW },
    );
    const ledger = await ledgerOf(user);
    expect(ledger.questionsAbout).toStrictEqual([]);
  });

  it('refuses a start date in the future', async () => {
    const user = await setup('track-future');
    await expect(
      asUser(user, async (ctx) => updateProfile(ctx, { trackFrom: '2026-12-25' }), { now: NOW }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });
});
