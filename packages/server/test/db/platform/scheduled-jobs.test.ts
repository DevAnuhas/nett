/**
 * pg_cron / pg_net wiring (migration 20261202300003): guarded so a bare database is unaffected,
 * and correct where pg_net and the vault secrets exist. The pg_net path runs inside a transaction
 * that is always rolled back, so nothing outlives the test.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TxSql } from '../../../src/db.ts';
import { createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from './outcomes.ts';

const ROLLBACK = 'rollback-on-purpose';

interface Queued {
  url: string;
  auth: string | null;
}

/** Installs pg_net and the secrets in a transaction, runs `fn`, returns the queued requests, rolls back. */
async function withPgNet(fn: (tx: TxSql) => Promise<unknown>): Promise<Queued[]> {
  let queued: Queued[] = [];
  try {
    await testSql().begin(async (tx) => {
      await tx`create extension if not exists pg_net`;
      await tx`select vault.create_secret('https://nett.example.test/', 'nett_app_url')`;
      await tx`select vault.create_secret('cron-secret-for-tests-0123456789', 'nett_cron_secret')`;
      await fn(tx);
      const rows = await tx<Queued[]>`
        select url, headers->>'authorization' as auth from net.http_request_queue order by id`;
      queued = [...rows];
      throw new Error(ROLLBACK);
    });
  } catch (error) {
    if (!(error instanceof Error) || error.message !== ROLLBACK) throw error;
  }
  return queued;
}

/** [what schedule_jobs reported, what it should report given the installed extensions]. */
async function scheduleOutcome(): Promise<[string, string]> {
  const [ext] = await testSql()<{ both: boolean }[]>`
    select count(*) filter (where extname in ('pg_cron', 'pg_net')) = 2 as both from pg_extension`;
  const [row] = await testSql()<{ status: string }[]>`select nett.schedule_jobs() as status`;
  return [(row?.status ?? '').split(':')[0] ?? '', ext?.both === true ? 'scheduled' : 'skipped'];
}

async function callOutcome(path: string): Promise<string> {
  try {
    const [row] = await testSql()<{ id: number | null }[]>`select nett.call_app(${path}) as id`;
    return row?.id === null ? 'null' : 'queued';
  } catch (error) {
    return codeOf(error);
  }
}

describe('scheduled jobs wiring', () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser('jobs');
  });

  afterAll(async () => {
    await deleteTestUsers(user);
  });

  it('schedules only where pg_cron and pg_net are installed', async () => {
    const [reported, expected] = await scheduleOutcome();
    expect(reported).toBe(expected);
  });

  it('is a no-op without pg_net or secrets, and refuses unknown paths', async () => {
    await expect(
      Promise.all([callOutcome('/api/cron/tick'), callOutcome('/api/anything')]),
    ).resolves.toStrictEqual(['null', '22023']);
  });

  it('calls the app routes with the cron secret once pg_net and the vault secrets exist', async () => {
    const queued = await withPgNet(async (tx) => tx`select nett.call_app('/api/cron/tick')`);
    expect(queued).toStrictEqual([
      { url: 'https://nett.example.test/api/cron/tick', auth: 'Bearer cron-secret-for-tests-0123456789' },
    ]);
  });

  it('asks the dispatcher to run when notifications are inserted, once per statement', async () => {
    const queued = await withPgNet(async (tx) => {
      await tx`insert into nett.notifications (owner_id, kind, title, body)
               values (${user.userId}, 'alert', 'Test', 'One'), (${user.userId}, 'alert', 'Test', 'Two')`;
    });
    expect(queued.map((q) => q.url)).toStrictEqual(['https://nett.example.test/api/push/dispatch']);
  });
});
