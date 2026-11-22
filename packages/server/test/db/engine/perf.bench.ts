/**
 * Engine performance budgets, measured on a warm local database (not part of the vitest suite: the
 * DB suite runs files in parallel on one database, so wall-clock budgets there are noise).
 *
 *   scripts/test-db.sh 55433
 *   NETT_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55433/postgres \
 *     bun packages/server/test/db/engine/perf.bench.ts
 *
 * Budgets (brief): ingestSms < 150 ms (median of 40 warm calls), a 200-row import < 2 s.
 * Exits 1 when a budget is missed.
 */
import { registerBlobStore } from '../../../src/db.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { importStatement } from '../../../src/imports.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, closeTestSql, createTestUser, deleteTestUsers } from '../helpers.ts';
import { MemoryBlobStore } from '../memory-blobs.ts';
import { createBank, NOW } from './helpers.ts';
import { sms, statementFile, testBank } from './testbank.ts';
import type { FileRow } from './testbank.ts';

const SMS_BUDGET_MS = 150;
const IMPORT_BUDGET_MS = 2000;
const MERCHANTS = ['SAMPLE CAFE', 'SAMPLE GROCER', 'SAMPLE PHARMACY', 'SAMPLE BOOKSHOP', 'SAMPLE FUEL'];

function day(i: number): string {
  return `2026-11-${String((i % 28) + 1).padStart(2, '0')}`;
}

function rowFor(i: number): FileRow {
  const date = day(i);
  switch (i % 6) {
    case 0: {
      return { date, desc: 'FEE SERVICE', amount: -2500 };
    }
    case 1: {
      return { date, desc: 'ATM SAMPLE BRANCH', amount: -503_000 };
    }
    case 2: {
      return { date, desc: `TRANSFER PAYEE ${i}`, amount: -150_000 };
    }
    case 3: {
      return { date, desc: 'INTEREST', amount: 1234 };
    }
    default: {
      return { date, desc: `PURCHASE ${MERCHANTS[i % MERCHANTS.length] ?? ''}`, amount: -(10_000 + i * 100) };
    }
  }
}

function percentile(values: readonly number[], p: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
}

async function main(): Promise<boolean> {
  registerBlobStore(new MemoryBlobStore());
  const restore = swapParsersForTests([testBank]);
  const user = await createTestUser('bench');
  try {
    await createBank(user, {
      name: 'Bench bank',
      aliases: [
        { kind: 'card_last4', value: '1234' },
        { kind: 'account_number', value: '8000000001' },
      ],
    });
    const times: number[] = [];
    for (let i = 0; i < 45; i += 1) {
      const merchant = MERCHANTS[i % MERCHANTS.length] ?? 'SAMPLE';
      const text = sms({
        type: 'purchase',
        card: '1234',
        amount: `${100 + i}.00`,
        ccy: 'LKR',
        merchant,
        at: `${day(i)}T10:${String(i % 60).padStart(2, '0')}:00+05:30`,
      });
      const start = performance.now();
      // oxlint-disable-next-line no-await-in-loop -- each SMS is timed on its own
      await asUser(user, async (ctx) =>
        ingestSms(ctx, { text, sender: 'TESTBANK', receivedAt: `${day(i)}T10:30:00+05:30`, via: 'test' }),
      );
      if (i >= 5) times.push(performance.now() - start);
    }
    const rows = Array.from({ length: 200 }, (_, i) => rowFor(i)).toSorted((a, b) =>
      a.date < b.date ? -1 : Number(a.date > b.date),
    );
    const bytes = statementFile({
      account: '8000000001',
      opening: 100_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows,
    });
    const start = performance.now();
    const result = await asUser(
      user,
      async (ctx) =>
        importStatement(ctx, { fileName: 'bench.txt', bytes, mimeType: 'text/plain', via: 'test' }),
      { now: NOW },
    );
    const importMs = performance.now() - start;
    const median = percentile(times, 0.5);
    process.stdout.write(
      `ingestSms ms: median ${median.toFixed(1)}, p90 ${percentile(times, 0.9).toFixed(1)}, max ${percentile(times, 1).toFixed(1)} (budget ${SMS_BUDGET_MS})\n` +
        `import 200 rows: ${importMs.toFixed(1)} ms, ${result.status}, matched ${result.summary?.matchedEstimates ?? 0} (budget ${IMPORT_BUDGET_MS})\n`,
    );
    return median < SMS_BUDGET_MS && importMs < IMPORT_BUDGET_MS && result.status === 'reconciled';
  } finally {
    restore();
    await deleteTestUsers(user);
    await closeTestSql();
  }
}

// oxlint-disable-next-line node/no-top-level-await -- a script bun runs directly; it is never require()d
if (!(await main())) process.exitCode = 1;
