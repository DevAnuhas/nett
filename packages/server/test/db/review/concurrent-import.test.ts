/**
 * Review probe (security/money review): two imports of the same never-reconciled place that
 * overlap in time must not both plan as the "first import". Before the per-place lock, both wrote
 * an opening-balance plug, each passed its own SQL closing check (it could not see the other's
 * uncommitted lines), both committed, and the verified balance was double-counted.
 *
 * Realistic trigger: an agent importing "my last two statements" with parallel MCP tool calls, or
 * a double-submitted upload. The barrier only makes the interleaving deterministic: Nov is written
 * and closing-checked but held uncommitted until Dec has either finished (no serialisation) or
 * parked on the place's advisory lock (serialised).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { importStatement } from '../../../src/imports.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { balanceOf, createBank, NOW } from '../engine/helpers.ts';
import { statementFile, testBank } from '../engine/testbank.ts';

const ACCOUNT = '8000000777';

const NOV = statementFile({
  account: ACCOUNT,
  opening: 10_000_000,
  period: ['2026-11-01', '2026-11-30'],
  rows: [{ date: '2026-11-10', desc: 'PURCHASE SAMPLE CAFE', amount: -150_000 }],
});
// Dec opens exactly where Nov closed: 9,850,000; closes at 9,800,000.
const DEC = statementFile({
  account: ACCOUNT,
  opening: 9_850_000,
  period: ['2026-12-01', '2026-12-31'],
  rows: [{ date: '2026-12-05', desc: 'PURCHASE SAMPLE MART', amount: -50_000 }],
});

/** Transactions waiting for this place's import lock (nett.import:<place id>). */
async function waitingImportLocks(placeId: string): Promise<number> {
  const rows = await testSql()<{ n: number }[]>`
    select count(*)::integer as n from pg_locks
    where locktype = 'advisory' and not granted
      and ((classid::bigint << 32) | objid::bigint) = hashtextextended(${`nett.import:${placeId}`}, 0)`;
  return rows[0]?.n ?? 0;
}

/** Resolves once `done()` is true or a transaction waits on the place's import lock. */
async function untilDoneOrParked(placeId: string, done: () => boolean): Promise<void> {
  await vi.waitFor(
    async () => {
      if (done() || (await waitingImportLocks(placeId)) > 0) return;
      throw new Error('Dec is still running');
    },
    { timeout: 10_000, interval: 20 },
  );
}

async function importAs(user: TestUser, fileName: string, bytes: Uint8Array) {
  return asUser(
    user,
    async (ctx) => importStatement(ctx, { fileName, bytes, mimeType: 'text/plain', via: 'test' }),
    { now: NOW },
  );
}

/** Resolves once `flag()` is true. */
async function until(flag: () => boolean, what: string): Promise<void> {
  await vi.waitFor(
    () => {
      if (!flag()) throw new Error(`waiting for ${what}`);
    },
    { timeout: 10_000, interval: 10 },
  );
}

/** Imports Dec and records when it has settled (fulfilled or rejected). */
async function importDec(user: TestUser, state: { decDone: boolean }) {
  try {
    return await importAs(user, 'dec.txt', DEC);
  } finally {
    state.decDone = true;
  }
}

async function openingPlugs(user: TestUser, bank: string): Promise<number> {
  const rows = await asUser(
    user,
    async (ctx) => ctx.tx<{ n: number }[]>`
      select count(*)::integer as n from nett.ledger_lines where account_id = ${bank} and clear_state = 'opening'`,
  );
  return rows[0]?.n ?? 0;
}

describe('review: concurrent first imports of one place', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  it('two consecutive statements imported at once leave one opening plug and the last closing', async () => {
    const user = await createTestUser('rev-race');
    users.push(user);
    const bank = await createBank(user, {
      name: 'Race savings',
      aliases: [{ kind: 'account_number', value: ACCOUNT }],
    });

    const state = { novWritten: false, release: false, decDone: false };
    const novImport = asUser(
      user,
      async (ctx) => {
        const result = await importStatement(ctx, {
          fileName: 'nov.txt',
          bytes: NOV,
          mimeType: 'text/plain',
          via: 'test',
        });
        state.novWritten = true;
        await until(() => state.release, 'the barrier');
        return result;
      },
      { now: NOW },
    );
    await until(() => state.novWritten, 'Nov to be written');
    const decImport = importDec(user, state);
    await untilDoneOrParked(bank, () => state.decDone);
    state.release = true;
    const [novResult, decResult] = await Promise.all([novImport, decImport]);

    expect([novResult.status, decResult.status]).toStrictEqual(['reconciled', 'reconciled']);
    const { cleared } = await balanceOf(user, bank);
    await expect(openingPlugs(user, bank)).resolves.toBe(1);
    expect(cleared).toBe(9_800_000);
  });
});
