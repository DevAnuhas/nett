/**
 * The sign-in email log behind honest "try again after" times: when only (no address, no user),
 * pruned after a day, reachable only through two functions for the runtime role.
 */
import { afterAll, describe, expect, it } from 'vitest';
import type { TxSql } from '../../../src/db.ts';
import { oldestAuthEmailSendSince, recordAuthEmailSend } from '../../../src/system.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

const MINUTE = 60_000;

class RollbackError extends Error {
  override name = 'RollbackError';
}

/**
 * Runs `fn` as service_role (which, like nett_app, may execute the functions) in a transaction
 * that is always rolled back: the log is project-wide, so no test may leave rows behind.
 */
async function inRollback<T>(fn: (sql: TxSql) => Promise<T>): Promise<T> {
  let result: T | undefined;
  try {
    await testSql().begin(async (tx) => {
      await tx.unsafe('set local role service_role');
      result = await fn(tx);
      throw new RollbackError();
    });
  } catch (error) {
    if (!(error instanceof RollbackError)) throw error;
  }
  if (result === undefined) throw new Error('nothing returned');
  return result;
}

/** The SQLSTATE a signed-in user gets for `query` ('ok' when it ran). */
async function asUserCode(user: TestUser, query: string): Promise<string> {
  try {
    await asUser(user, async (ctx) => ctx.tx.unsafe(query));
    return 'ok';
  } catch (error) {
    const code: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : null;
    return typeof code === 'string' ? code : 'unknown';
  }
}

describe('auth email send log', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('answers the oldest send in the last hour, and prunes sends older than a day', async () => {
    // A unique, far-off instant: nothing real is near it, and the transaction is rolled back anyway.
    const now = new Date(Date.UTC(2091, 0, 1) + Math.floor(Math.random() * 1e6) * MINUTE);
    const result = await inRollback(async (sql) => {
      for (const minutesAgo of [25 * 60, 50, 10, 0]) {
        // oxlint-disable-next-line no-await-in-loop -- sends happen one after another
        await recordAuthEmailSend(sql, new Date(now.getTime() - minutesAgo * MINUTE));
      }
      // service_role cannot read the table either: the oldest send of the last two days shows the prune.
      const kept = await oldestAuthEmailSendSince(sql, new Date(now.getTime() - 2 * 24 * 60 * MINUTE));
      const oldest = await oldestAuthEmailSendSince(sql, new Date(now.getTime() - 60 * MINUTE));
      return { oldestKept: kept?.toISOString(), oldest: oldest?.toISOString() };
    });
    const fiftyMinutesAgo = new Date(now.getTime() - 50 * MINUTE).toISOString();
    expect(result).toStrictEqual({ oldestKept: fiftyMinutesAgo, oldest: fiftyMinutesAgo });
  });

  it('answers null when nothing was sent in the window', async () => {
    const now = new Date(Date.UTC(2092, 0, 1) + Math.floor(Math.random() * 1e6) * MINUTE);
    const oldest = await inRollback(async (sql) => {
      await recordAuthEmailSend(sql, new Date(now.getTime() - 61 * MINUTE));
      return { value: await oldestAuthEmailSendSince(sql, new Date(now.getTime() - 60 * MINUTE)) };
    });
    expect(oldest).toStrictEqual({ value: null });
  });

  it('is unreachable for a signed-in user: no table access, no function access', async () => {
    const user = await createTestUser('auth-sends');
    users.push(user);
    await expect(
      Promise.all([
        asUserCode(user, 'select * from nett.auth_email_sends'),
        asUserCode(user, 'insert into nett.auth_email_sends default values'),
        asUserCode(user, 'select nett.record_auth_email_send(now())'),
        asUserCode(user, 'select nett.oldest_auth_email_send(now())'),
      ]),
    ).resolves.toStrictEqual(['42501', '42501', '42501', '42501']);
  });

  it('lets only the runtime role (and service_role) call the functions, never touch the table', async () => {
    const [row] = await testSql()<Record<string, boolean>[]>`
      select
        has_function_privilege('nett_app', 'nett.record_auth_email_send(timestamptz)', 'execute') as app_record,
        has_function_privilege('nett_app', 'nett.oldest_auth_email_send(timestamptz)', 'execute') as app_oldest,
        has_function_privilege('anon', 'nett.record_auth_email_send(timestamptz)', 'execute') as anon_record,
        has_function_privilege('authenticated', 'nett.oldest_auth_email_send(timestamptz)', 'execute') as user_oldest,
        has_table_privilege('nett_app', 'nett.auth_email_sends', 'select') as app_select,
        (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'nett.auth_email_sends'::regclass) as rls,
        (select count(*) = 0 from pg_policies where schemaname = 'nett' and tablename = 'auth_email_sends') as no_policies`;
    expect(row).toStrictEqual({
      app_record: true,
      app_oldest: true,
      anon_record: false,
      user_oldest: false,
      app_select: false,
      rls: true,
      no_policies: true,
    });
  });
});
