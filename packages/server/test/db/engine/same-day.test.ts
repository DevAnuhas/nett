/**
 * Same-day continuation (security/money review): an export taken mid-day, then again in the
 * evening with more rows on the same day, reconciles and leaves two checkpoints for that date; the
 * newer is the verified balance.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importStatement } from '../../../src/imports.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank } from './helpers.ts';
import { statementFile, testBank } from './testbank.ts';
import type { FileRow } from './testbank.ts';

const CAFE: FileRow = { date: '2026-11-30', desc: 'PURCHASE SAMPLE CAFE', amount: -100_000 };
const MART: FileRow = { date: '2026-11-30', desc: 'PURCHASE SAMPLE MART', amount: -50_000 };

function export30Nov(rows: readonly FileRow[]): Uint8Array {
  return statementFile({
    account: '8000000001',
    opening: 10_000_000,
    period: ['2026-11-30', '2026-11-30'],
    rows,
  });
}

async function importAt(user: TestUser, bytes: Uint8Array, at: string): Promise<string> {
  const result = await asUser(
    user,
    async (ctx) =>
      importStatement(ctx, { fileName: '30nov.txt', bytes, mimeType: 'text/plain', via: 'test' }),
    { now: new Date(at) },
  );
  return result.status;
}

async function checkpoints(user: TestUser, bank: string) {
  return asUser(user, async (ctx) => {
    const all = await ctx.tx<{ as_of: string; balance_minor: number }[]>`
      select as_of::text, balance_minor from nett.checkpoints where account_id = ${bank} order by created_at, id`;
    const latest = await ctx.tx<{ as_of: string; balance_minor: number }[]>`
      select as_of::text, balance_minor from nett.latest_checkpoints where account_id = ${bank}`;
    return {
      all: all.map((c) => [c.as_of, c.balance_minor]),
      latest: latest.map((c) => [c.as_of, c.balance_minor]),
    };
  });
}

describe('same-day continuation', () => {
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
      name: 'Test savings',
      aliases: [{ kind: 'account_number', value: '8000000001' }],
    });
    return { user, bank };
  }

  it('reconciles the evening export and keeps both checkpoints, the newer one verified', async () => {
    const { user, bank } = await setup('sameday-ok');
    const statuses = [
      await importAt(user, export30Nov([CAFE]), '2026-11-30T13:00:00+05:30'),
      await importAt(user, export30Nov([CAFE, MART]), '2026-11-30T21:00:00+05:30'),
    ];
    expect({ statuses, checkpoints: await checkpoints(user, bank) }).toStrictEqual({
      statuses: ['reconciled', 'reconciled'],
      checkpoints: {
        all: [
          ['2026-11-30', 9_900_000],
          ['2026-11-30', 9_850_000],
        ],
        latest: [['2026-11-30', 9_850_000]],
      },
    });
  });

  it('adds no checkpoint when a later export of the day changes nothing', async () => {
    const { user, bank } = await setup('sameday-same');
    await importAt(user, export30Nov([CAFE]), '2026-11-30T13:00:00+05:30');
    // Same rows, different bytes (a re-download with a trailing newline): nothing new to verify.
    const again = new Uint8Array([...export30Nov([CAFE]), 10]);
    const status = await importAt(user, again, '2026-11-30T21:00:00+05:30');
    expect({ status, checkpoints: await checkpoints(user, bank) }).toStrictEqual({
      status: 'reconciled',
      checkpoints: { all: [['2026-11-30', 9_900_000]], latest: [['2026-11-30', 9_900_000]] },
    });
  });

  it('still holds an export of the verified day that does not continue the verified balance', async () => {
    const { user, bank } = await setup('sameday-gap');
    await importAt(user, export30Nov([CAFE]), '2026-11-30T13:00:00+05:30');
    // Opens at 10,000,000 without the morning row: the ledger is verified at 9,900,000.
    const status = await importAt(user, export30Nov([MART]), '2026-11-30T21:00:00+05:30');
    expect({ status, checkpoints: await checkpoints(user, bank) }).toStrictEqual({
      status: 'held',
      checkpoints: { all: [['2026-11-30', 9_900_000]], latest: [['2026-11-30', 9_900_000]] },
    });
  });
});
