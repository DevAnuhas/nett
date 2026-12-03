/**
 * Freshness on place summaries (design review 2, item 3): lastCountedOn for cash, valueAsOf for
 * investments. Synthetic only; every test makes its own owners.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { createAccount, getBalances } from '../../../src/accounts.ts';
import type { AccountSummary } from '../../../src/contracts.ts';
import type { Ctx } from '../../../src/db.ts';
import { one } from '../../../src/db.ts';
import { recordCashCount } from '../../../src/entries.ts';
import { setPlan } from '../../../src/planning.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

const at = (iso: string) => ({ now: new Date(iso) });
const DEC2 = at('2026-12-02T06:00:00Z'); // 11:30 in Colombo

function byKind(list: readonly AccountSummary[], kind: AccountSummary['kind']): AccountSummary {
  const found = list.find((a) => a.kind === kind);
  if (!found) throw new Error(`no ${kind} place`);
  return found;
}

/** Orders [kind, …] rows by kind, for comparing lists without depending on place order. */
function byKindFirst(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]).localeCompare(String(b[0]));
}

function placeOf(list: readonly AccountSummary[], id: string): AccountSummary {
  const found = list.find((a) => a.id === id);
  if (!found) throw new Error(`no place ${id}`);
  return found;
}

async function holdingPlace(ctx: Ctx, name: string): Promise<{ id: string; accountId: string }> {
  const row = one(
    await ctx.tx<
      { id: string; account_id: string }[]
    >`select id, account_id from nett.holdings where name = ${name}`,
    name,
  );
  return { id: row.id, accountId: row.account_id };
}

async function addMmf(ctx: Ctx, name: string, prices: readonly string[]): Promise<string> {
  await setPlan(ctx, { section: 'holding', holding: { kind: 'mmf', name, unitsMicro: 1_000_000_000 } });
  const h = await holdingPlace(ctx, name);
  for (const asOf of prices) {
    // oxlint-disable-next-line no-await-in-loop -- prices land in this order on purpose (latest date wins, not latest insert)
    await setPlan(ctx, { section: 'holding_price', holdingId: h.id, priceMicro: 35_000_000, asOf });
  }
  return h.accountId;
}

describe('freshness on place summaries', () => {
  const users: TestUser[] = [];
  afterAll(async () => deleteTestUsers(...users));

  async function owner(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  it('dates a cash count in the owner time zone (just after midnight in Colombo is the next day)', async () => {
    const user = await owner('fr-cash-tz');
    const before = await asUser(user, async (ctx) => byKind(await getBalances(ctx), 'cash'), DEC2);
    await asUser(user, async (ctx) => recordCashCount(ctx, { countedMinor: 0 }), at('2026-12-02T20:00:00Z'));
    const after = await asUser(
      user,
      async (ctx) => byKind(await getBalances(ctx), 'cash'),
      at('2026-12-03T04:00:00Z'),
    );
    expect(before.lastCountedOn).toBeNull();
    expect(after.lastCountedOn).toBe('2026-12-03');
    expect(after.valueAsOf).toBeNull();
  });

  it('takes the latest cash count', async () => {
    const user = await owner('fr-cash-latest');
    await asUser(user, async (ctx) => recordCashCount(ctx, { countedMinor: 0 }), at('2026-11-20T06:00:00Z'));
    await asUser(user, async (ctx) => recordCashCount(ctx, { countedMinor: 0 }), at('2026-12-01T06:00:00Z'));
    const cash = await asUser(user, async (ctx) => byKind(await getBalances(ctx), 'cash'), DEC2);
    expect(cash.lastCountedOn).toBe('2026-12-01');
  });

  it('dates an MMF by its price, the latest as-of date winning even when an older one arrives later', async () => {
    const user = await owner('fr-mmf');
    const place = await asUser(
      user,
      async (ctx) => {
        const id = await addMmf(ctx, 'Sample Money Fund', ['2026-11-20', '2026-11-28', '2026-11-10']);
        return placeOf(await getBalances(ctx), id);
      },
      DEC2,
    );
    expect(place.valueAsOf).toBe('2026-11-28');
    expect(place.lastCountedOn).toBeNull();
  });

  it('dates a manual asset by when it was valued', async () => {
    const user = await owner('fr-manual');
    const place = await asUser(
      user,
      async (ctx) => {
        await setPlan(ctx, {
          section: 'holding',
          holding: {
            kind: 'manual_asset',
            name: 'Sample car',
            manualValueMinor: 420_000_000,
            valuedOn: '2026-10-01',
          },
        });
        const car = await holdingPlace(ctx, 'Sample car');
        return placeOf(await getBalances(ctx), car.accountId);
      },
      DEC2,
    );
    expect(place.valueAsOf).toBe('2026-10-01');
  });

  it('leaves fixed deposits, bank accounts and uncounted cash without a date', async () => {
    const user = await owner('fr-none');
    const list = await asUser(
      user,
      async (ctx) => {
        await createAccount(ctx, { kind: 'bank', name: 'Sample current', currency: 'LKR' });
        await setPlan(ctx, {
          section: 'holding',
          holding: {
            kind: 'fixed_deposit',
            name: 'Sample deposit',
            principalMinor: 20_000_000,
            rateBps: 900,
            startDate: '2026-07-15',
            maturityDate: '2027-01-15',
          },
        });
        return getBalances(ctx);
      },
      DEC2,
    );
    expect(list.map((p) => [p.kind, p.lastCountedOn, p.valueAsOf]).toSorted(byKindFirst)).toStrictEqual([
      ['bank', null, null],
      ['cash', null, null],
      ['investment', null, null],
    ]);
  });

  it("never shows another owner's counts or prices (RLS)", async () => {
    const alice = await owner('fr-alice');
    const bob = await owner('fr-bob');
    await asUser(
      alice,
      async (ctx) => {
        await recordCashCount(ctx, { countedMinor: 0 });
        await addMmf(ctx, 'Alice fund', ['2026-11-30']);
      },
      DEC2,
    );
    const bobs = await asUser(
      bob,
      async (ctx) => {
        await addMmf(ctx, 'Bob fund', []);
        return getBalances(ctx);
      },
      DEC2,
    );
    expect(bobs.map((p) => [p.kind, p.lastCountedOn, p.valueAsOf]).toSorted(byKindFirst)).toStrictEqual([
      ['cash', null, null],
      ['investment', null, null],
    ]);
  });
});
