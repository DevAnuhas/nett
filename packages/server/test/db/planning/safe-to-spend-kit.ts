/**
 * Shared set-up for the Safe to spend DB tests (D-129): a user with a known current account and a
 * salary on the 25th, paydays, and recurring charges on the bank's statement that detection reads
 * and the person confirms. Synthetic data only; no module-level state.
 */
import { addDays, addMonths } from '@nett/core/planning/dates.ts';
import { createAccount } from '../../../src/accounts.ts';
import { one } from '../../../src/db.ts';
import type { Ctx } from '../../../src/db.ts';
import { onTransactionsPosted, setPlan } from '../../../src/planning.ts';
import { decideRecurringCharge, listRecurringCharges } from '../../../src/recurring.ts';
import { asUser, createTestUser } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { placeByName, postTxn, spend } from './fixtures.ts';

/** 09:30 in Colombo on the given day. */
export const at = (day: string): { now: Date } => ({ now: new Date(`${day}T04:00:00Z`) });
export const LKR = (minor: number): { minor: number; currency: string } => ({ minor, currency: 'LKR' });

export const HOSTING = 129_900;

export interface Ws {
  user: TestUser;
  bank: string;
  salary: string;
  subscriptions: string;
  eatingOut: string;
}

/** A user with a current account (salary on the 25th, so a cycle 25 Nov - 24 Dec) and a known balance. */
export async function workspace(users: TestUser[], label: string, opening = 50_000_000): Promise<Ws> {
  const user = await createTestUser(label);
  users.push(user);
  return asUser(user, async (ctx) => {
    const bank = await createAccount(ctx, {
      kind: 'bank',
      name: 'Sample current',
      currency: 'LKR',
      startingBalanceMinor: opening,
    });
    await setPlan(ctx, { section: 'income', name: 'Sample salary', isSalary: true, expectedDay: 25 });
    return {
      user,
      bank: bank.id,
      salary: await placeByName(ctx, 'Sample salary'),
      subscriptions: await placeByName(ctx, 'Subscriptions'),
      eatingOut: await placeByName(ctx, 'Eating out'),
    };
  });
}

export async function payday(ctx: Ctx, ws: Ws, date = '2026-11-25', amount = 25_000_000): Promise<void> {
  const id = await postTxn(ctx, {
    kind: 'income',
    date,
    lines: [
      [ws.bank, amount],
      [ws.salary, -amount],
    ],
  });
  await onTransactionsPosted(ctx, [id]);
}

/** Four monthly dates, the last on `last` (detection's monthly evidence). */
export function monthlyEnding(last: string): string[] {
  return [-3, -2, -1, 0].map((months) => addMonths(last, months));
}

/** Five weekly dates, the last on `last` (detection's weekly evidence). */
export function weeklyEnding(last: string): string[] {
  return [-4, -3, -2, -1, 0].map((weeks) => addDays(last, 7 * weeks));
}

/** Charges of one merchant and amount on the bank's statement, each clearing its own purchase. */
export async function seedCharges(
  ctx: Ctx,
  ws: Ws,
  charges: { dates: readonly string[]; amount?: number; merchant?: string },
): Promise<void> {
  const amount = charges.amount ?? HOSTING;
  const merchant = charges.merchant ?? 'SAMPLE HOSTING';
  const original = one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.originals (kind, fingerprint, storage_path, received_at, via)
      values ('statement', ${crypto.randomUUID()}, ${`${ctx.userId}/sample.csv`}, ${ctx.now}, 'test') returning id`,
  ).id;
  const importId = one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.statement_imports (original_id, account_id, bank_code, format, status)
      values (${original}, ${ws.bank}, 'combank', 'combank-csv-v1', 'reconciled') returning id`,
  ).id;
  for (const [seq, date] of charges.dates.entries()) {
    const row = one(
      // oxlint-disable-next-line no-await-in-loop -- each charge has its own statement row
      await ctx.tx<{ id: string }[]>`
        insert into nett.statement_rows (import_id, account_id, seq, txn_date, description, amount_minor, fingerprint, outcome)
        values (${importId}, ${ws.bank}, ${seq}, ${date}, ${merchant}, ${-amount}, ${crypto.randomUUID()}, 'created')
        returning id`,
    ).id;
    const txn = one(
      // oxlint-disable-next-line no-await-in-loop -- the purchase this statement row clears
      await ctx.tx<{ id: string }[]>`
        insert into nett.transactions (kind, state, source, purchase_date, posted_date, description, merchant)
        values ('purchase', 'confirmed', 'statement', ${date}, ${date}, ${merchant}, ${merchant})
        returning id`,
    ).id;
    // oxlint-disable-next-line no-await-in-loop -- both lines of the purchase above
    await ctx.tx`
      insert into nett.ledger_lines (transaction_id, account_id, amount_minor, currency, clear_state, cleared_on, statement_row_id)
      values (${txn}, ${ws.bank}, ${-amount}, 'LKR', 'cleared', ${date}, ${row}),
             (${txn}, ${ws.subscriptions}, ${amount}, 'LKR', null, null, null)`;
  }
}

/** Confirms the merchant's series as Plan's Confirm does: it must be a suggestion on ctx.now. */
export async function confirmSeries(ctx: Ctx, merchant = 'SAMPLE HOSTING'): Promise<void> {
  const charges = await listRecurringCharges(ctx);
  const pattern = one(
    charges.suggestions.filter((s) => s.merchant === merchant),
    `${merchant} suggestion`,
  );
  await decideRecurringCharge(ctx, {
    seriesId: pattern.seriesId,
    evidenceVersion: pattern.evidenceVersion,
    decision: 'confirmed',
  });
}

/**
 * Four monthly SAMPLE HOSTING charges on the bank's statement, the last on `last`, so detection
 * expects the next one a month later; then the series is confirmed, as Plan's Confirm does.
 */
export async function confirmedMonthlyCharge(
  ctx: Ctx,
  ws: Ws,
  last: string,
  amount = HOSTING,
): Promise<void> {
  await seedCharges(ctx, ws, { dates: monthlyEnding(last), amount });
  await confirmSeries(ctx);
}

/** The SAMPLE HOSTING charge arriving by SMS on `date`, before its statement. */
export function payHostingOn(date: string): (ctx: Ctx, ws: Ws) => Promise<void> {
  return async (ctx, ws) => {
    await spend(ctx, {
      from: ws.bank,
      category: ws.subscriptions,
      amount: HOSTING,
      date,
      merchant: 'SAMPLE HOSTING',
    });
  };
}
