/**
 * Review of Delete account through the app API (docs/ios/API.md "Delete account"), beyond the
 * route's own tests:
 *
 * - every refused attempt leaves an `account.delete` row. The web hands whatever was typed to the
 *   shared deletion, which audits the refusal; the app's body check runs first and must not lose
 *   that row (the handler audits a write's refused input for the same reason).
 * - the route counts against the per-minute write limit, and the 21st write runs nothing.
 * - an ended session or an OAuth client's token is refused before anything runs.
 * - a function without its secret key refuses as switched off (409) and says why in its log, as
 *   Start over logs its files staying for want of a Storage key.
 *
 * Storage is the server tests' fake bucket (the global fetch), Auth deletes as Auth does. Each test
 * makes its own users; synthetic data only.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DELETE_ACCOUNT_PHRASE } from '@nett/server/typed-confirmation.ts';
import { authUserLeft, filesOf, under } from '../../../server/test/db/account/deletion-kit.ts';
import { createTestUser, deleteTestUsers } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { fakeStorage } from '../../../server/test/support/fake-storage.ts';
import {
  appApi,
  appApiForDeletion,
  auditOutcomes,
  buildRequest,
  endSessions,
  errorCode,
  readReply,
} from './kit.ts';
import type { DeletionApi } from './kit.ts';

const DELETE = '/v1/account/delete';

/** The person's `account.delete*` rows: `[action, outcome, detail.error or '-']`. */
async function deletionRows(user: TestUser): Promise<string[][]> {
  const rows = await auditOutcomes(user);
  return rows.filter(([action]) => action?.startsWith('account.delete') === true);
}

/** What the function's log was handed (the Edge function logs an Error's message). */
function logLine(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

describe('delete account (app), review', () => {
  const users: TestUser[] = [];
  const apis: DeletionApi[] = [];

  async function deletionApi(opts: { now?: () => Date } = {}): Promise<DeletionApi> {
    const api = await appApiForDeletion(opts);
    apis.push(api);
    return api;
  }

  beforeAll(async () => {
    await deletionApi();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await deleteTestUsers(...users);
    await Promise.all(apis.map(async (api) => api.end()));
  });

  async function person(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  function shared(): DeletionApi {
    const [api] = apis;
    if (api === undefined) throw new Error('beforeAll has not run');
    return api;
  }

  it('audits a phrase the deletion refuses as account.delete (the use-case’s own row)', async () => {
    const me = await person('app-delrev-phrase');
    const store = fakeStorage(filesOf(me.userId));
    const reply = await shared().api.call(me, 'POST', DELETE, { body: { confirmation: 'delete' } });
    expect([reply.status, errorCode(reply)]).toStrictEqual([400, 'invalid_input']);
    await expect(deletionRows(me)).resolves.toStrictEqual([['account.delete', 'error', 'invalid_input']]);
    await expect(authUserLeft(me.userId)).resolves.toBe(1);
    expect(under(store, me.userId)).toHaveLength(2);
  });

  it('audits every body it refuses before the deletion runs, as the web’s refusals are: one account.delete row each', async () => {
    const me = await person('app-delrev-body');
    const store = fakeStorage(filesOf(me.userId));
    const bodies: unknown[] = [
      { confirmation: 'x'.repeat(101) },
      {},
      { confirmation: 5 },
      // Someone else's id: the strict object refuses it, and the attempt must still be on record.
      { confirmation: DELETE_ACCOUNT_PHRASE, userId: crypto.randomUUID() },
    ];
    const statuses: [number, string][] = [];
    for (const body of bodies) {
      // oxlint-disable-next-line no-await-in-loop -- one attempt after another, as a person retries
      const reply = await shared().api.call(me, 'POST', DELETE, { body });
      statuses.push([reply.status, errorCode(reply)]);
    }
    expect(statuses).toStrictEqual(bodies.map(() => [400, 'invalid_input']));
    await expect(authUserLeft(me.userId)).resolves.toBe(1);
    expect(under(store, me.userId)).toHaveLength(2);
    await expect(deletionRows(me)).resolves.toStrictEqual(
      bodies.map(() => ['account.delete', 'error', 'invalid_input']),
    );
  });

  it('counts as a write: after 20 writes in a minute it is refused with 429 and nothing runs', async () => {
    const minute = new Date('2026-12-05T09:15:30.000Z');
    const { api } = await deletionApi({ now: () => minute });
    const me = await person('app-delrev-rate');
    const store = fakeStorage(filesOf(me.userId));
    const writes: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- fill the minute's 20 writes first
      const reply = await api.call(me, 'PATCH', '/v1/me', { body: { digestHour: i % 24 } });
      writes.push(reply.status);
    }
    expect(writes).toStrictEqual(Array.from({ length: 20 }, () => 200));
    const refused = await api.call(me, 'POST', DELETE, { body: { confirmation: DELETE_ACCOUNT_PHRASE } });
    expect([refused.status, errorCode(refused), refused.headers.get('retry-after')]).toStrictEqual([
      429,
      'rate_limited',
      '30',
    ]);
    await expect(authUserLeft(me.userId)).resolves.toBe(1);
    expect(under(store, me.userId)).toHaveLength(2);
    await expect(deletionRows(me)).resolves.toStrictEqual([]);
  });

  it('refuses a session that has ended with 401 before anything runs: nothing switched off, removed or logged', async () => {
    const { api } = shared();
    const me = await person('app-delrev-ended');
    const store = fakeStorage(filesOf(me.userId));
    const { token } = await api.signIn(me);
    await endSessions(me);
    const reply = await readReply(
      await api.handler(
        buildRequest(token, 'POST', DELETE, { body: { confirmation: DELETE_ACCOUNT_PHRASE } }),
      ),
    );
    expect([reply.status, errorCode(reply)]).toStrictEqual([401, 'unauthorized']);
    await expect(authUserLeft(me.userId)).resolves.toBe(1);
    expect([under(store, me.userId).length, store.deletes]).toStrictEqual([2, []]);
    await expect(auditOutcomes(me)).resolves.toStrictEqual([]);
  });

  it('refuses an OAuth client’s token (client_id) with 401 before anything runs', async () => {
    const { api } = shared();
    const me = await person('app-delrev-client');
    const store = fakeStorage(filesOf(me.userId));
    const { token } = await api.signIn(me, { claims: { client_id: 'sample-client' } });
    const reply = await readReply(
      await api.handler(
        buildRequest(token, 'POST', DELETE, { body: { confirmation: DELETE_ACCOUNT_PHRASE } }),
      ),
    );
    expect([reply.status, errorCode(reply)]).toStrictEqual([401, 'unauthorized']);
    await expect(authUserLeft(me.userId)).resolves.toBe(1);
    expect([under(store, me.userId).length, store.deletes]).toStrictEqual([2, []]);
    await expect(auditOutcomes(me)).resolves.toStrictEqual([]);
  });

  it('logs why it refused when the function has no secret key, so a misconfigured function is seen', async () => {
    const logged: string[] = [];
    const api = await appApi({
      onError: (error) => {
        logged.push(logLine(error));
      },
    });
    const me = await person('app-delrev-nokey');
    const reply = await api.call(me, 'POST', DELETE, { body: { confirmation: DELETE_ACCOUNT_PHRASE } });
    expect([reply.status, errorCode(reply)]).toStrictEqual([409, 'conflict']);
    await expect(authUserLeft(me.userId)).resolves.toBe(1);
    expect(logged).toStrictEqual([expect.stringMatching(/delete.*key|key.*delete/iu)]);
  });
});
