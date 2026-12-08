/**
 * Review-26: the SQL filter of `unassignedReach` in loadPendingLines is a hand-written copy of core
 * `withinReach`, and only the core predicate is held to `matchEstimates` (a unit property test). This
 * holds the SQL to the predicate on the edges: the 10 % bound taken on the line's own amount (so it
 * is not symmetric), tiny amounts, both ends of the date window, and another currency.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { unassignedReach, withinReach } from '@nett/core/reconcile/matching.ts';
import type { UnassignedReach } from '@nett/core/reconcile/matching.ts';
import type { Ctx } from '../../../src/db.ts';
import { attachReceipt } from '../../../src/entries.ts';
import { loadPendingLines } from '../../../src/engine/import-load.ts';
import { loadPlaces } from '../../../src/engine/places.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { NOW } from './helpers.ts';

/** Receipts waiting on Unassigned payment: [label, date, minor, currency]; each spends `minor`. */
const RECEIPTS: [string, string, number, string][] = [
  ['the row amount', '2026-11-18', 100_000, 'LKR'],
  ['10 % over, on its own amount', '2026-11-18', 111_111, 'LKR'],
  ['just past 10 % over', '2026-11-18', 111_112, 'LKR'],
  ['10 % under, on its own amount', '2026-11-18', 90_910, 'LKR'],
  ['just past 10 % under', '2026-11-18', 90_909, 'LKR'],
  ['the window start', '2026-11-12', 100_000, 'LKR'],
  ['a day before the window', '2026-11-11', 100_000, 'LKR'],
  ['the window end', '2026-11-19', 100_000, 'LKR'],
  ['a day after the window', '2026-11-20', 100_000, 'LKR'],
  ['another currency', '2026-11-18', 100_000, 'USD'],
  ['a cent over the tiny row', '2026-11-18', 11, 'LKR'],
  ['two cents over the tiny row', '2026-11-18', 12, 'LKR'],
  ['a cent under the tiny row', '2026-11-18', 9, 'LKR'],
];

/** The reach of statement rows on 18 Nov: a Rs 1,000.00 spend, a Rs 0.10 spend and a Rs 1,000.00 credit. */
function reachOfRows(): UnassignedReach {
  const reach = unassignedReach(
    [-100_000, -10, 100_000].map((amount) => ({ txnDate: '2026-11-18', valueDate: null, amount })),
    'LKR',
  );
  if (reach === null) throw new Error('rows have a reach');
  return reach;
}

/** The receipts, made: transaction id -> label. */
async function makeReceipts(ctx: Ctx): Promise<Map<string, string>> {
  const made = new Map<string, string>();
  for (const [i, [label, date, minor, currency]] of RECEIPTS.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- one receipt at a time
    const r = await attachReceipt(ctx, {
      bytes: new Uint8Array([i, i + 1, i + 2]),
      mimeType: 'image/jpeg',
      via: 'web',
      extracted: { merchant: `Sample Shop ${String(i)}`, date, total: { minor, currency } },
    });
    if (!r.created || r.joined) throw new Error(`${label} did not wait on Unassigned payment`);
    made.set(r.transactionId, label);
  }
  return made;
}

/** Every line on Unassigned payment, as core sees one. */
async function unassignedLines(
  ctx: Ctx,
): Promise<{ id: string; amount: number; currency: string; purchaseDate: string }[]> {
  return ctx.tx<{ id: string; amount: number; currency: string; purchaseDate: string }[]>`
    select t.id, l.amount_minor::integer as amount, l.currency, t.purchase_date::text as "purchaseDate"
    from nett.transactions t join nett.ledger_lines l on l.transaction_id = t.id
    join nett.accounts a on a.id = l.account_id and a.system_role = 'unassigned_payment'`;
}

function labels(ids: readonly string[], made: ReadonlyMap<string, string>): string[] {
  return ids.map((id) => made.get(id) ?? id).toSorted();
}

describe('the Unassigned reach in SQL (review-26)', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('loads exactly the Unassigned lines core withinReach reaches', async () => {
    const user = await createTestUser('reach-sql');
    users.push(user);
    const reach = reachOfRows();
    const { made, loaded, all } = await asUser(
      user,
      async (ctx) => {
        const receipts = await makeReceipts(ctx);
        const lines = await loadPendingLines(ctx, await loadPlaces(ctx), {
          placeIds: [],
          unassignedReach: reach,
        });
        return { made: receipts, loaded: lines.map((l) => l.transactionId), all: await unassignedLines(ctx) };
      },
      { now: NOW },
    );
    const reached = all.filter((l) => withinReach(l, reach)).map((l) => l.id);
    expect({ sql: labels(loaded, made), core: labels(reached, made) }).toStrictEqual({
      sql: [
        '10 % over, on its own amount',
        '10 % under, on its own amount',
        'a cent over the tiny row',
        'the row amount',
        'the window end',
        'the window start',
      ],
      core: [
        '10 % over, on its own amount',
        '10 % under, on its own amount',
        'a cent over the tiny row',
        'the row amount',
        'the window end',
        'the window start',
      ],
    });
  });
});
