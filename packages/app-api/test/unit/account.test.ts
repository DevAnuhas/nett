/**
 * Delete account from the app, the parts that need no database: what the app is told for each of
 * the shared deletion's outcomes, the log line's scope for a failed step, and the refusal before
 * anything starts when the function has no secret key.
 */
import { describe, expect, it } from 'vitest';
import type { DeleteAccountStep } from '@nett/server/account-deletion.ts';
import { createDb } from '@nett/server/db.ts';
import { AppApiError } from '../../src/errors.ts';
import { answerFor, deleteAccountFromApp, deleteStepScope } from '../../src/account.ts';

const USER = '0b9f2c1e-4d5a-4f6b-8c7d-9e0f1a2b3c4d';
const REVOKED = { devices: 1, agentTokens: 0, oauthGrants: 0, pushSubscriptions: 0, apnsTokens: 1 };

describe('answerFor', () => {
  it('tells the app deleted, stopped at a named step, or unconfirmed; never the counts', () => {
    expect([
      answerFor({
        status: 'deleted',
        revoked: REVOKED,
        filesRemoved: 2,
        lateFilesRemoved: 0,
        authLogRemoved: 3,
      }),
      answerFor({
        status: 'deleted',
        revoked: REVOKED,
        filesRemoved: 2,
        lateFilesRemoved: null,
        authLogRemoved: 3,
      }),
      answerFor({ status: 'already_deleted', lateFilesRemoved: 0, authLogRemoved: null }),
      answerFor({ status: 'stopped', stoppedAt: 'files', revoked: REVOKED }),
      answerFor({ status: 'stopped', stoppedAt: 'account', revoked: REVOKED, filesRemoved: 2 }),
      answerFor({ status: 'unconfirmed', revoked: REVOKED, filesRemoved: 2 }),
    ]).toStrictEqual([
      { status: 'deleted', filesLeft: false },
      { status: 'deleted', filesLeft: true },
      { status: 'deleted', filesLeft: false },
      { status: 'stopped', stoppedAt: 'files' },
      { status: 'stopped', stoppedAt: 'account' },
      { status: 'unconfirmed' },
    ]);
  });
});

describe('deleteStepScope', () => {
  it('names the owner only for steps that can concern an account already gone, as the web does', () => {
    const steps: DeleteAccountStep[] = ['files', 'account', 'confirm', 'auth_log', 'late_files'];
    expect(steps.map((step) => deleteStepScope(USER, step))).toStrictEqual([
      'account.delete.files',
      'account.delete.account',
      `account.delete.confirm owner=${USER}`,
      `account.delete.auth_log owner=${USER}`,
      `account.delete.late_files owner=${USER}`,
    ]);
  });
});

describe('deleteAccountFromApp', () => {
  it('refuses with 503 before anything starts when the function has no secret key (the pool is never used)', async () => {
    const sql = createDb('postgresql://nobody:nothing@127.0.0.1:1/none', { max: 1 });
    const refused = deleteAccountFromApp(
      {
        sql,
        actor: { type: 'web', userId: USER, id: 'sample-session' },
        now: new Date('2026-12-05T10:00:00+05:30'),
        services: { accountDeletion: null },
        onError: () => {
          // Nothing to log: nothing ran.
        },
      },
      'delete my account',
    );
    await expect(refused).rejects.toStrictEqual(
      new AppApiError('unavailable', "Deleting your account isn't available right now. Nothing was deleted."),
    );
    await sql.end({ timeout: 0 });
  });
});
