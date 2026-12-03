/**
 * RLS through the app API: user B, with a valid session, aims every id-taking endpoint at user A's
 * rows. Every read and write answers 404 (a missing row is never a leak), and A's ledger is the
 * same afterwards. B's lists never include A's rows.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApi, errorCode, field, groupMemberQuestion, text, tickingClock } from './kit.ts';
import type { Api, CallOptions } from './kit.ts';
import { API_START, seedRichUser } from './seed.ts';
import type { Seeded } from './seed.ts';

/** A's rows, counted per table (what B's attempts must not change). */
async function footprint(user: TestUser): Promise<Record<string, number>> {
  const [row] = await testSql()<Record<string, number>[]>`
    select
      (select count(*)::integer from nett.transactions where owner_id = ${user.userId} and state <> 'void') as live,
      (select count(*)::integer from nett.questions where owner_id = ${user.userId} and status = 'open') as open,
      (select count(*)::integer from nett.rules where owner_id = ${user.userId} and active) as rules,
      (select count(*)::integer from nett.devices where owner_id = ${user.userId} and revoked_at is null) as devices,
      (select count(*)::integer from nett.accounts where owner_id = ${user.userId} and archived_at is null) as places,
      (select count(*)::integer from nett.account_aliases where owner_id = ${user.userId}) as aliases`;
  return row ?? {};
}

describe('one user cannot reach another user’s rows through the app API', () => {
  let alice: Seeded;
  let bob: TestUser;
  let api: Api;
  let ids: Record<string, string>;

  beforeAll(async () => {
    alice = await seedRichUser('app-iso-alice');
    bob = await createTestUser('app-iso-bob');
    api = await appApi({ now: tickingClock(API_START) });
    const queue = await api.call(alice.user, 'GET', '/v1/questions', { query: { limit: '200' } });
    const transactions = await api.call(alice.user, 'GET', '/v1/transactions', { query: { limit: '1' } });
    const imports = await api.call(alice.user, 'GET', '/v1/imports');
    ids = {
      ...alice.refs,
      question: text(field(queue, 'singles', 0), 'id'),
      groupKey: text(field(queue, 'groups', 0), 'key'),
      transaction: text(field(transactions, 'items', 0), 'id'),
      import: text(field(imports, 'imports', 0), 'importId'),
      member: await groupMemberQuestion(api, alice.user, 'SAMPLE SUPERMARKET'),
    };
  });

  afterAll(async () => {
    await deleteTestUsers(alice.user, bob);
  });

  const attempts: [string, string, (ids: Record<string, string>) => string, CallOptions?][] = [
    ['GET', 'account', (i) => `/v1/accounts/${i['account:combank']}`],
    ['GET', 'transaction', (i) => `/v1/transactions/${i.transaction}`],
    ['GET', 'import', (i) => `/v1/imports/${i.import}`],
    ['GET', 'question', (i) => `/v1/questions/${i.question}`],
    ['GET', 'a group member question', (i) => `/v1/questions/${i.member}`],
    [
      'PATCH',
      'edit a transaction',
      (i) => `/v1/transactions/${i.transaction}`,
      { body: { description: 'B was here' } },
    ],
    [
      'POST',
      'void a transaction',
      (i) => `/v1/transactions/${i.transaction}/void`,
      { body: { reason: 'B' } },
    ],
    ['POST', 'answer a question', (i) => `/v1/questions/${i.question}/answer`, { body: { optionId: 'a' } }],
    ['POST', 'dismiss a question', (i) => `/v1/questions/${i.question}/dismiss`],
    ['POST', 'undo a rule', (i) => `/v1/rules/${i['rule:rides']}/undo`],
    ['PATCH', 'rename a place', (i) => `/v1/accounts/${i['account:wallet']}`, { body: { name: 'B wallet' } }],
    ['POST', 'archive a place', (i) => `/v1/accounts/${i['account:wallet']}/archive`],
    [
      'POST',
      'add an alias',
      (i) => `/v1/accounts/${i['account:combank']}/aliases`,
      { body: { kind: 'card_last4', value: '9999' } },
    ],
    ['DELETE', 'revoke a device', (i) => `/v1/devices/${i['device:seed']}`],
  ];

  it.each(attempts)('%s: %s is not found', async (method, _what, path, opts) => {
    const reply = await api.call(bob, method, path(ids), opts);
    expect(`${reply.status} ${errorCode(reply)}`).toBe('404 not_found');
  });

  it('answers B’s lookup of A’s open question exactly as it answers an id nobody has', async () => {
    const [foreign, unknown] = await Promise.all([
      api.call(bob, 'GET', `/v1/questions/${ids.question}`),
      api.call(bob, 'GET', `/v1/questions/${crypto.randomUUID()}`),
    ]);
    expect(foreign.status).toBe(404);
    expect(foreign.body).toStrictEqual(unknown.body);
    const own = await api.call(alice.user, 'GET', `/v1/questions/${ids.question}`);
    expect(own.status).toBe(200);
  });

  it('refuses B’s writes that name A’s places or people inside a body', async () => {
    const replies = await Promise.all([
      api.call(bob, 'POST', '/v1/transactions', {
        body: {
          amount: { minor: 100, currency: 'LKR' },
          direction: 'out',
          description: 'B',
          accountId: ids['account:combank'],
        },
      }),
      api.call(bob, 'POST', '/v1/people/settle', {
        body: {
          personId: ids['person:ama'],
          amount: { minor: 100, currency: 'LKR' },
          direction: 'they_paid_me',
          accountId: ids['account:cash'],
        },
      }),
      api.call(bob, 'POST', '/v1/question-groups/answer', {
        body: {
          groupKey: ids.groupKey,
          answer: { custom: { type: 'categorize', categoryId: ids['category:groceries'] } },
        },
      }),
    ]);
    expect(replies.map((r) => r.status)).toStrictEqual([404, 404, 404]);
  });

  it('leaves A’s ledger exactly as it was', async () => {
    const before = await footprint(alice.user);
    await Promise.all(attempts.map(async ([method, , path, opts]) => api.call(bob, method, path(ids), opts)));
    await expect(footprint(alice.user)).resolves.toStrictEqual(before);
  });

  it('never lists A’s rows in B’s lists', async () => {
    const [transactions, accounts, queue] = await Promise.all([
      api.call(bob, 'GET', '/v1/transactions', { query: { limit: '200' } }),
      api.call(bob, 'GET', '/v1/accounts'),
      api.call(bob, 'GET', '/v1/questions'),
    ]);
    expect(field(transactions, 'items')).toStrictEqual([]);
    expect(JSON.stringify(accounts.body)).not.toContain(ids['account:combank']);
    expect(queue.body).toStrictEqual({ groups: [], singles: [], progress: null });
  });
});
