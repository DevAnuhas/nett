/**
 * What deleting an account asks of Supabase Auth's own tables, on the system path (system.ts,
 * D-107): whether the auth user still exists, and purging Auth's audit log of a deleted user.
 * Real-shaped GoTrue rows (auth-audit-kit.ts); each test owns its users.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, PoolBusyError, withinDeadline } from '../../../src/db.ts';
import type { Sql, TxSql } from '../../../src/db.ts';
import { authUserExists, purgeAuthAuditLog } from '../../../src/system.ts';
import {
  createTestUser,
  deleteAsAuth,
  deleteTestUsers,
  supabaseAdminSql,
  TEST_DATABASE_URL,
  testSql,
} from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import {
  adminEvent,
  authAuditLeft,
  authAuditMentions,
  forgetAuthAudit,
  ownEvent,
  recordAuthAudit,
  SERVICE_ACTOR,
} from './auth-audit-kit.ts';

/** A promise and the function that settles it. */
function gate(): { opened: Promise<void>; open: () => void } {
  const out: { open?: () => void } = {};
  // oxlint-disable-next-line promise/avoid-new -- a gate the test opens by hand
  const opened = new Promise<void>((resolve) => {
    out.open = resolve;
  });
  return {
    opened,
    open: () => {
      out.open?.();
    },
  };
}

const ROLL_BACK = 'rolled back on purpose';

/** Runs `work` in a transaction that is always rolled back: a purge here can never touch other files' rows. */
async function rolledBack<T>(work: (tx: TxSql) => Promise<T>): Promise<T> {
  const seen: { outcome?: { value: T } } = {};
  try {
    await testSql().begin(async (tx) => {
      seen.outcome = { value: await work(tx) };
      throw new Error(ROLL_BACK);
    });
  } catch (error) {
    if (!(error instanceof Error && error.message === ROLL_BACK)) throw error;
  }
  const { outcome } = seen;
  if (outcome === undefined) throw new Error('the rolled-back work did not finish');
  return outcome.value;
}

/** What `work` was rejected with, or null when it was not. */
async function failureOf(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
    return null;
  } catch (error) {
    return error;
  }
}

describe('auth records on the system path', () => {
  const users: TestUser[] = [];
  let admin: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterAll(async () => {
    await admin.end({ timeout: 5 });
    await forgetAuthAudit(users);
    await deleteTestUsers(...users);
  });

  async function user(label: string): Promise<TestUser> {
    const made = await createTestUser(label);
    users.push(made);
    return made;
  }

  describe('authUserExists', () => {
    it('is true for a live user, false once Auth deleted them, and false for an id nobody has', async () => {
      const live = await user('exists-live');
      const deleted = await user('exists-deleted');
      await deleteAsAuth(admin, deleted.userId);
      expect({
        live: await authUserExists(testSql(), live.userId),
        deleted: await authUserExists(testSql(), deleted.userId),
        nobody: await authUserExists(testSql(), crypto.randomUUID()),
      }).toStrictEqual({ live: true, deleted: false, nobody: false });
    });

    it('refuses a malformed id instead of answering “gone” for it', async () => {
      await expect(authUserExists(testSql(), 'not-a-uuid')).rejects.toThrow(RangeError);
    });

    it('is withdrawn at the deadline on a busy pool, so the caller hears “unknown”, and the pool keeps working', async () => {
      const someone = await user('exists-busy');
      const pool = createDb(TEST_DATABASE_URL, { max: 1 });
      try {
        const held = gate();
        const holding = pool.begin(async (tx) => {
          await tx`select 1`;
          await held.opened;
        });
        const outcome = await failureOf(
          withinDeadline(async (signal) => authUserExists(pool, someone.userId, { signal }), 200),
        );
        held.open();
        await holding;
        expect({
          busy: outcome instanceof PoolBusyError,
          // The withdrawn query never ran on the freed connection; a new one answers.
          after: await authUserExists(pool, someone.userId),
        }).toStrictEqual({ busy: true, after: true });
      } finally {
        await pool.end({ timeout: 5 });
      }
    });
  });

  describe('purgeAuthAuditLog', () => {
    it('removes every entry that names a deleted user, by id as the actor or in the traits, and nothing else', async () => {
      const gone = await user('purge-gone');
      const other = await user('purge-other');
      const goneEntries = [
        await recordAuthAudit(adminEvent(gone, 'user_signedup')),
        await recordAuthAudit(ownEvent(gone, 'user_recovery_requested')),
        await recordAuthAudit(ownEvent(gone, 'login')),
        await recordAuthAudit(ownEvent(gone, 'logout')),
      ];
      const otherEntries = [
        await recordAuthAudit(ownEvent(other, 'login')),
        await recordAuthAudit(adminEvent(other, 'user_modified')),
      ];
      await deleteAsAuth(admin, gone.userId);
      // GoTrue logs the deletion itself, naming the person, in the same transaction.
      goneEntries.push(await recordAuthAudit(adminEvent(gone, 'user_deleted')));
      const before = await authAuditMentions(gone);
      const purged = await purgeAuthAuditLog(testSql(), gone.userId);
      expect({
        before,
        purged,
        left: await authAuditLeft(goneEntries),
        mentions: await authAuditMentions(gone),
        otherLeft: await authAuditLeft(otherEntries),
        again: await purgeAuthAuditLog(testSql(), gone.userId),
      }).toStrictEqual({
        before: 5,
        purged: 5,
        left: [],
        mentions: 0,
        otherLeft: otherEntries,
        again: 0,
      });
    });

    it('refuses while the user still exists, and removes nothing', async () => {
      const live = await user('purge-live');
      const entry = await recordAuthAudit(ownEvent(live, 'login'));
      const refused = await failureOf(purgeAuthAuditLog(testSql(), live.userId));
      expect({ refused: refused instanceof Error, left: await authAuditLeft([entry]) }).toStrictEqual({
        refused: true,
        left: [entry],
      });
    });

    it('refuses a malformed id', async () => {
      await expect(purgeAuthAuditLog(testSql(), 'not-a-uuid')).rejects.toThrow(RangeError);
    });

    it('refuses the service actor’s nil id before asking the database (rolled back, whatever happens)', async () => {
      const live = await user('purge-nil-ts');
      const entry = await recordAuthAudit(adminEvent(live, 'user_signedup'));
      const seen = await rolledBack(async (tx) => {
        const refusal = await tx
          .savepoint(async (sp) => purgeAuthAuditLog(sp, SERVICE_ACTOR))
          .then(() => null)
          .catch((error: unknown) => error);
        const left = await tx`select 1 from auth.audit_log_entries where id = ${entry}`;
        return { rangeError: refusal instanceof RangeError, entryLeft: left.length };
      });
      expect(seen).toStrictEqual({ rangeError: true, entryLeft: 1 });
    });

    it('the function itself refuses the nil id: no auth user has it, and every Admin API event names it as the actor', async () => {
      const live = await user('purge-nil-sql');
      const entry = await recordAuthAudit(adminEvent(live, 'user_signedup'));
      const seen = await rolledBack(async (tx) => {
        const refused = await tx
          .savepoint(async (sp) => sp`select nett.purge_auth_audit(${SERVICE_ACTOR}::uuid)`)
          .then(() => false)
          .catch(() => true);
        const left = await tx`select 1 from auth.audit_log_entries where id = ${entry}`;
        return { refused, entryLeft: left.length };
      });
      expect(seen).toStrictEqual({ refused: true, entryLeft: 1 });
    });
  });

  it('only the runtime role (and service_role) may call either; signed-in users and anon may not', async () => {
    const rows = await testSql()<{ role: string; fn: string; allowed: string }[]>`
      select r.role, f.fn,
             case when has_function_privilege(r.role, f.fn, 'execute') then 'yes' else 'no' end as allowed
      from (values ('nett_app'), ('service_role'), ('authenticated'), ('anon')) as r(role),
           (values ('nett.auth_user_exists(uuid)'), ('nett.purge_auth_audit(uuid)')) as f(fn)
      order by f.fn, r.role`;
    expect(rows.map((r) => `${r.fn} ${r.role} ${r.allowed}`)).toStrictEqual([
      'nett.auth_user_exists(uuid) anon no',
      'nett.auth_user_exists(uuid) authenticated no',
      'nett.auth_user_exists(uuid) nett_app yes',
      'nett.auth_user_exists(uuid) service_role yes',
      'nett.purge_auth_audit(uuid) anon no',
      'nett.purge_auth_audit(uuid) authenticated no',
      'nett.purge_auth_audit(uuid) nett_app yes',
      'nett.purge_auth_audit(uuid) service_role yes',
    ]);
  });
});
