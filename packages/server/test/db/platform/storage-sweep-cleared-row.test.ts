/**
 * Part 2's cleared row (D-119) under the real schema: it must take off the list only the failed
 * removal the run retried. A run asks for error rows older than the grace period, so a second
 * Start over failure younger than a day is not the one it retries; the cleared row it writes at the
 * database's now() must not hide that second failure from the next day's run.
 *
 * Users are this file's own (createTestUser), deleted in afterAll; results are filtered to them.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { createSweepDb } from '../../../src/platform/storage-sweep.ts';
import { listStartOverLeftovers } from '../../../src/system.ts';
import { createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

async function errorRow(user: TestUser, at: Date): Promise<void> {
  await testSql()`
    insert into nett.audit_log (owner_id, actor_type, action, outcome, detail, at)
    values (${user.userId}, 'web', 'web.start_over_files', 'error', '{"error": "storage_failed"}'::jsonb, ${at})`;
}

async function failedAtFor(user: TestUser, before: Date): Promise<string[]> {
  const rows = await listStartOverLeftovers(testSql(), { before, limit: 1000 });
  return rows.filter((r) => r.ownerId === user.userId).map((r) => r.failedAt.toISOString());
}

describe('storage sweep: the cleared row covers only the failure it retried', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('a Start over failure younger than a day when an older one is cleared is listed the next day', async () => {
    const user = await createTestUser('sweep-cleared-row');
    users.push(user);
    const now = Date.now();
    const first = new Date(now - 3 * DAY);
    const second = new Date(now - 2 * HOUR);
    await errorRow(user, first);
    await errorRow(user, second);
    // Today's run: the grace cutoff is a day ago, so it retries the first failure only, then clears.
    const today = await failedAtFor(user, new Date(now - DAY));
    const db = createSweepDb(testSql(), { acquireTimeoutMs: 5000 });
    await db.recordLeftoversRemoved(
      { ownerId: user.userId, failedAt: first },
      1,
      new AbortController().signal,
    );
    // Tomorrow's run: its grace cutoff is about now, so the second failure is old enough.
    const tomorrow = await failedAtFor(user, new Date(now + 60_000));
    expect({ today, tomorrow }).toStrictEqual({
      today: [first.toISOString()],
      tomorrow: [second.toISOString()],
    });
  });
});
