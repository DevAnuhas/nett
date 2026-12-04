/**
 * Account deletion (D-107) at its edges: Auth's audit purge and the service actor, and calls to Auth
 * or Storage that never answer.
 *
 * 1. nett.purge_auth_audit promises it "can never erase a live account's trail, whoever calls it",
 *    because it refuses while the user exists. GoTrue writes every Admin API event (user_signedup,
 *    user_modified, user_deleted) with the nil id as its actor (the secret key's service actor), and
 *    no auth user has that id. So a purge for the nil id passes the check and erases the Admin API
 *    trail of every account, live ones included.
 * 2. Every database step has a deadline (acquireTimeoutMs), but the Auth and Storage calls have
 *    none. When Auth's answer never comes back (a connection that goes silent after the request is
 *    sent), the use-case never settles: the sheet stays busy until the platform kills the request,
 *    and the person sees the error page instead of deleted, stopped or unconfirmed. If Auth did
 *    delete the user, step 4 never runs and no log line names the owner, so Auth's audit entries
 *    (email, IP address) stay with nothing to find them by. A Storage call that never answers does
 *    the same at step 2, after phones and agents were already disconnected.
 *
 * Synthetic users, a fake Storage (test/support/fake-storage.ts) and an Auth fake that deletes as
 * Supabase Auth does (auth-audit-kit.ts). Each test owns its users. The nil-id purge runs inside a
 * transaction that is always rolled back, so other files' rows are never touched.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { deleteAccount } from '../../../src/account-deletion.ts';
import type { DeleteAccountResult } from '../../../src/contracts.ts';
import type { Sql } from '../../../src/db.ts';
import { purgeAuthAuditLog } from '../../../src/system.ts';
import { fakeStorage } from '../../support/fake-storage.ts';
import { createTestUser, deleteTestUsers, supabaseAdminSql, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { fullOwner } from './account-kit.ts';
import type { FullOwner } from './account-kit.ts';
import {
  adminEvent,
  deleteAsGoTrue,
  forgetAuthAudit,
  recordAuthAudit,
  SERVICE_ACTOR,
} from './auth-audit-kit.ts';
import { asked, authUserLeft, filesOf, ports, stoppedAt, web } from './deletion-kit.ts';

/** How long a deletion may take here before the test calls it hung (its deadlines are 500 ms). */
const HUNG_AFTER_MS = 5000;

/** Why the purge's transaction ends: always rolled back, so other files' rows are never touched. */
const ROLL_BACK = 'rolled back on purpose';

interface NilPurge {
  /** Whether the purge for the nil id was refused. */
  refused: boolean;
  /** Whether the live person's entry was still there after it. */
  liveEntryLeft: number;
}

/**
 * Purges Auth's audit log for GoTrue's service actor (the nil id) as the system path does, looks
 * whether `entry` survived, and rolls everything back.
 */
async function purgeServiceActorThenRollBack(entry: string): Promise<NilPurge> {
  const seen: NilPurge = { refused: false, liveEntryLeft: -1 };
  try {
    await testSql().begin(async (tx) => {
      try {
        await tx.savepoint(async (sp) => purgeAuthAuditLog(sp, SERVICE_ACTOR));
      } catch {
        seen.refused = true;
      }
      const left = await tx`select 1 from auth.audit_log_entries where id = ${entry}`;
      seen.liveEntryLeft = left.length;
      throw new Error(ROLL_BACK);
    });
  } catch (error) {
    if (!(error instanceof Error && error.message === ROLL_BACK)) throw error;
  }
  return seen;
}

/** A call whose answer never comes back: never settles. */
async function never(): Promise<void> {
  // oxlint-disable-next-line promise/avoid-new -- a call that never answers is the point
  await new Promise<void>(() => {
    // never settles
  });
}

/** How a deletion ended: its status and where it stopped, or 'hung' when it has not settled in time. */
interface Settled {
  status: DeleteAccountResult['status'] | 'hung';
  stoppedAt: string | null;
}

/** Races the deletion against HUNG_AFTER_MS. */
async function settles(deletion: Promise<DeleteAccountResult>): Promise<Settled> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // oxlint-disable-next-line promise/avoid-new -- a timer racing the deletion
  const hung = new Promise<Settled>((resolve) => {
    timer = setTimeout(() => {
      resolve({ status: 'hung', stoppedAt: null });
    }, HUNG_AFTER_MS);
  });
  try {
    return await Promise.race([
      deletion.then((result) => ({ status: result.status, stoppedAt: stoppedAt(result) })),
      hung,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

describe('delete account at its edges', () => {
  const users: TestUser[] = [];
  let admin: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await admin.end({ timeout: 5 });
    await forgetAuthAudit(users);
    await deleteTestUsers(...users);
  });

  async function owner(label: string): Promise<FullOwner> {
    const made = await fullOwner(label);
    users.push(made.user);
    return made;
  }

  it('purging Auth’s audit log never erases a live person’s trail: the service actor’s nil id is refused', async () => {
    const live = await createTestUser('edges-purge-nil-live');
    users.push(live);
    const signedUp = await recordAuthAudit(adminEvent(live, 'user_signedup'));
    await expect(purgeServiceActorThenRollBack(signedUp)).resolves.toStrictEqual({
      refused: true,
      liveEntryLeft: 1,
    });
  });

  it('answers, never hangs, when Auth deletes the user and its answer never comes back', async () => {
    const a = await owner('edges-auth-never-answers');
    fakeStorage(filesOf(a.user.userId));
    const recorder = ports(admin, async (userId) => {
      await deleteAsGoTrue(admin, userId); // Auth commits the delete...
      await never(); // ...and the gateway holds the answer
    });
    const outcome = await settles(
      deleteAccount(testSql(), web(a.user), recorder.ports, asked({ acquireTimeoutMs: 500 })),
    );
    expect({ ...outcome, authUserLeft: await authUserLeft(a.user.userId) }).toStrictEqual({
      status: 'deleted',
      stoppedAt: null,
      authUserLeft: 0,
    });
  });

  it('answers “stopped at the files”, never hangs, when Storage never answers', async () => {
    const a = await owner('edges-storage-never-answers');
    fakeStorage(filesOf(a.user.userId), { beforeDelete: never });
    const recorder = ports(admin);
    const outcome = await settles(
      deleteAccount(testSql(), web(a.user), recorder.ports, asked({ acquireTimeoutMs: 500 })),
    );
    expect({ ...outcome, authUserLeft: await authUserLeft(a.user.userId) }).toStrictEqual({
      status: 'stopped',
      stoppedAt: 'files',
      authUserLeft: 1,
    });
  });
});
