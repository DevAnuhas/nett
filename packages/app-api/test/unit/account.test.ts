/**
 * Delete account from the app, the parts that need no database: what the app is told for each of
 * the shared deletion's outcomes, with the web's words, and the refusal before anything starts
 * when the function has no secret key.
 */
import { describe, expect, it } from 'vitest';
import { UNCONFIRMED_WORDS, stoppedWords } from '@nett/server/account-deletion-words.ts';
import { createDb } from '@nett/server/db.ts';
import { AppApiError } from '../../src/errors.ts';
import { answerFor, deleteAccountFromApp } from '../../src/account.ts';

const USER = '0b9f2c1e-4d5a-4f6b-8c7d-9e0f1a2b3c4d';
const REVOKED = { devices: 1, agentTokens: 0, oauthGrants: 0, pushSubscriptions: 0, apnsTokens: 1 };

describe('answerFor', () => {
  it('tells the app deleted, stopped at a named step, or unconfirmed, with the web’s words; never the counts', () => {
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
      { status: 'stopped', stoppedAt: 'files', ...stoppedWords('files') },
      { status: 'stopped', stoppedAt: 'account', ...stoppedWords('account') },
      { status: 'unconfirmed', ...UNCONFIRMED_WORDS },
    ]);
  });

  it('gives each unfinished answer a heading the app can show as it is', () => {
    expect(answerFor({ status: 'stopped', stoppedAt: 'files', revoked: REVOKED })).toMatchObject({
      title: 'Your account isn’t deleted yet',
    });
    expect(answerFor({ status: 'unconfirmed', revoked: REVOKED, filesRemoved: 2 })).toMatchObject({
      title: 'Nett couldn’t confirm your account is deleted',
    });
  });
});

describe('deleteAccountFromApp', () => {
  it('refuses as switched off (409) before anything starts without a secret key, and logs why (the pool is never used)', async () => {
    const sql = createDb('postgresql://nobody:nothing@127.0.0.1:1/none', { max: 1 });
    const logged: unknown[] = [];
    const refused = deleteAccountFromApp(
      {
        sql,
        actor: { type: 'web', userId: USER, id: 'sample-session' },
        now: new Date('2026-12-05T10:00:00+05:30'),
        services: { accountDeletion: null },
        onError: (error) => {
          logged.push(error);
        },
      },
      'delete my account',
    );
    await expect(refused).rejects.toStrictEqual(
      new AppApiError('conflict', "Deleting your account isn't available right now. Nothing was deleted."),
    );
    expect(logged).toStrictEqual([
      new Error('delete account: refused, the function has no secret key (Storage, Auth Admin)'),
    ]);
    await sql.end({ timeout: 0 });
  });
});
