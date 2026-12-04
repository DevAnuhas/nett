/**
 * Delete account through the app API (docs/ios/API.md "Delete account"): the shared deletion
 * (accountDeletion.deleteAccount) behind the app's auth and session check, with the server tests'
 * fakes for Storage (an in-memory bucket as the global fetch) and Auth (deletes the user as Auth
 * does). Each test makes its own users; synthetic data only.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { accountDeletion } from '@nett/server';
import { stoppedWords } from '@nett/server/account-deletion-words.ts';
import { DELETE_ACCOUNT_PHRASE } from '@nett/server/typed-confirmation.ts';
import { authUserLeft, filesOf, under } from '../../../server/test/db/account/deletion-kit.ts';
import { createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { fakeStorage } from '../../../server/test/support/fake-storage.ts';
import { appApi, appApiForDeletion, errorCode, field } from './kit.ts';
import type { Api, DeletionApi } from './kit.ts';

describe('delete account (app)', () => {
  const users: TestUser[] = [];
  let deletion: DeletionApi | undefined;

  beforeAll(async () => {
    deletion = await appApiForDeletion();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await deleteTestUsers(...users);
    await deletion?.end();
  });

  async function person(label: string, opts: { demo?: boolean } = {}): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    if (opts.demo === true) {
      await testSql()`update nett.profiles set is_demo = true where owner_id = ${user.userId}`;
    }
    return user;
  }

  /** The handler with the deletion's Storage and Auth Admin (the server tests' fakes). */
  function withServices(): Api {
    if (deletion === undefined) throw new Error('beforeAll has not run');
    return deletion.api;
  }

  it('lists what deleting removes, in the web’s words, the phrase, and whether this is the demo', async () => {
    const api = withServices();
    const me = await person('app-del-list');
    const demo = await person('app-del-list-demo', { demo: true });
    const [mine, theirs] = [
      await api.call(me, 'GET', '/v1/account/deletion'),
      await api.call(demo, 'GET', '/v1/account/deletion'),
    ];
    expect(mine.body).toStrictEqual({
      deletes: accountDeletion.accountDeletionList(),
      phrase: DELETE_ACCOUNT_PHRASE,
      isDemo: false,
    });
    expect(field(theirs, 'isDemo')).toBe(true);
  });

  it('deletes the account with the phrase: the user and the files go, and the same token is refused after', async () => {
    const api = withServices();
    const me = await person('app-del-yes');
    const store = fakeStorage(filesOf(me.userId));
    const reply = await api.call(me, 'POST', '/v1/account/delete', {
      body: { confirmation: 'Delete my account ' },
    });
    expect([reply.status, reply.body]).toStrictEqual([200, { status: 'deleted', filesLeft: false }]);
    await expect(authUserLeft(me.userId)).resolves.toBe(0);
    expect(under(store, me.userId)).toStrictEqual([]);
    // Every session ended with the account: the app's own token is now refused (D-090).
    const after = await api.call(me, 'GET', '/v1/me');
    expect([after.status, errorCode(after)]).toStrictEqual([401, 'unauthorized']);
    // So is the same deletion sent again (an answer cut on its way back): the app reads that 401
    // as "probably deleted" and signs out locally (docs/ios/API.md "Delete account").
    const again = await api.call(me, 'POST', '/v1/account/delete', {
      body: { confirmation: DELETE_ACCOUNT_PHRASE },
    });
    expect([again.status, errorCode(again)]).toStrictEqual([401, 'unauthorized']);
  });

  it('audits every refused body as the web audits a refused deletion, and changes nothing', async () => {
    const api = withServices();
    const me = await person('app-del-bodies');
    const bodies: unknown[] = [
      { confirmation: 'x'.repeat(101) },
      {},
      { confirmation: 5 },
      { confirmation: DELETE_ACCOUNT_PHRASE, userId: me.userId },
    ];
    const statuses: number[] = [];
    for (const body of bodies) {
      // oxlint-disable-next-line no-await-in-loop -- one refusal after another, each audited
      const reply = await api.call(me, 'POST', '/v1/account/delete', { body });
      statuses.push(reply.status);
    }
    expect(statuses).toStrictEqual([400, 400, 400, 400]);
    const rows = await testSql()<{ action: string; outcome: string; detail: unknown }[]>`
      select action, outcome, detail from nett.audit_log
      where owner_id = ${me.userId} and action like 'account.delete%' order by id`;
    expect(rows).toStrictEqual(
      bodies.map(() => ({ action: 'account.delete', outcome: 'error', detail: { error: 'invalid_input' } })),
    );
    await expect(authUserLeft(me.userId)).resolves.toBe(1);
  });

  it('refuses another phrase before anything changes', async () => {
    const api = withServices();
    const me = await person('app-del-phrase');
    const store = fakeStorage(filesOf(me.userId));
    const reply = await api.call(me, 'POST', '/v1/account/delete', { body: { confirmation: 'delete' } });
    expect([reply.status, errorCode(reply), field(reply, 'error', 'message')]).toStrictEqual([
      400,
      'invalid_input',
      `Type ${DELETE_ACCOUNT_PHRASE} to confirm.`,
    ]);
    await expect(authUserLeft(me.userId)).resolves.toBe(1);
    expect(under(store, me.userId)).toHaveLength(2);
  });

  it('refuses the demo workspace, as the web does', async () => {
    const api = withServices();
    const demo = await person('app-del-demo', { demo: true });
    fakeStorage(filesOf(demo.userId));
    const reply = await api.call(demo, 'POST', '/v1/account/delete', {
      body: { confirmation: DELETE_ACCOUNT_PHRASE },
    });
    expect([reply.status, errorCode(reply)]).toStrictEqual([403, 'permission_denied']);
    await expect(authUserLeft(demo.userId)).resolves.toBe(1);
  });

  it('says it stopped at the files when Storage fails: the account is still there, and trying again finishes', async () => {
    const api = withServices();
    const me = await person('app-del-stop');
    fakeStorage(filesOf(me.userId), { failDelete: 1 });
    const stopped = await api.call(me, 'POST', '/v1/account/delete', {
      body: { confirmation: DELETE_ACCOUNT_PHRASE },
    });
    expect([stopped.status, stopped.body]).toStrictEqual([
      200,
      { status: 'stopped', stoppedAt: 'files', ...stoppedWords('files') },
    ]);
    await expect(authUserLeft(me.userId)).resolves.toBe(1);
    vi.unstubAllGlobals();
    fakeStorage(filesOf(me.userId));
    const again = await api.call(me, 'POST', '/v1/account/delete', {
      body: { confirmation: DELETE_ACCOUNT_PHRASE },
    });
    expect(again.body).toStrictEqual({ status: 'deleted', filesLeft: false });
  });

  it('refuses as switched off (409) before anything changes without a secret key, and logs why', async () => {
    const logged: unknown[] = [];
    const api = await appApi({
      onError: (error) => {
        logged.push(error);
      },
    });
    const me = await person('app-del-nokey');
    const reply = await api.call(me, 'POST', '/v1/account/delete', {
      body: { confirmation: DELETE_ACCOUNT_PHRASE },
    });
    expect([reply.status, errorCode(reply), field(reply, 'error', 'message')]).toStrictEqual([
      409,
      'conflict',
      "Deleting your account isn't available right now. Nothing was deleted.",
    ]);
    expect(logged.map(String)).toStrictEqual([
      'Error: delete account: refused, the function has no secret key (Storage, Auth Admin)',
    ]);
    await expect(authUserLeft(me.userId)).resolves.toBe(1);
    const [row] = await testSql()<{ n: number }[]>`
      select count(*)::int as n from nett.audit_log where owner_id = ${me.userId} and action like 'account.delete%'`;
    expect(row?.n).toBe(0);
  });
});
