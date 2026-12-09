/**
 * Every read endpoint against a seeded ledger (docs/ios/ARCHITECTURE.md §4.2), through the real
 * handler: the composed views, filters and paging, 404s for ids that are not the caller's, and
 * that reads never write an audit row. Nothing here writes, so the tests share one seeded user.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TOOLS, defaultUseCases } from '@nett/mcp/tools.ts';
import { asUser, createTestUser, deleteTestUsers } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApi, appAudit, errorCode, field, items, keysOf, text, tickingClock } from './kit.ts';
import type { Api, Reply } from './kit.ts';
import { institutionViews } from '../../src/views.ts';
import institutionsFixture from '../../fixtures/get-institutions.json' with { type: 'json' };
import { API_START, seedRichUser } from './seed.ts';
import type { Seeded } from './seed.ts';

/** A seeded ref that must exist. */
function ref(seeded: Seeded, name: string): string {
  const value = seeded.refs[name];
  if (value === undefined) throw new Error(`no ref ${name}`);
  return value;
}

/** The ids of a body's money places (`accounts`), in order. */
function placeIds(body: unknown): unknown[] {
  return items(body, 'accounts').map((a) => field(a, 'id'));
}

function names(reply: Reply, ...path: string[]): string[] {
  return items(reply, ...path).map((item) => String(field(item, 'name')));
}

describe('app API reads', () => {
  let seeded: Seeded;
  let plain: TestUser;
  let api: Api;

  beforeAll(async () => {
    seeded = await seedRichUser('app-reads');
    plain = await createTestUser('app-reads-plain');
    api = await appApi({ now: tickingClock(API_START) });
  });

  afterAll(async () => {
    await deleteTestUsers(seeded.user, plain);
  });

  const get = async (path: string, query?: Record<string, string>, user?: TestUser) =>
    api.call(user ?? seeded.user, 'GET', path, { query });

  it('get /v1/home composes Safe to spend, places, holdings, the queue, cycle spending and the profile', async () => {
    const home = await get('/v1/home');
    expect(home.status).toBe(200);
    expect(keysOf(home.body)).toStrictEqual(
      ['accounts', 'cycleSpending', 'holdings', 'profile', 'queue', 'safeToSpend'].toSorted(),
    );
    expect(field(home, 'cycleSpending', 'from')).toBe(field(home, 'safeToSpend', 'cycle', 'startsOn'));
    expect(field(home, 'profile')).toStrictEqual({
      displayName: null,
      baseCurrency: 'LKR',
      timeZone: 'Asia/Colombo',
      isDemo: false,
    });
    expect(text(home, 'safeToSpend', 'today', 'formatted')).toMatch(/^Rs /u);
  });

  it('get /v1/home caps the queue with queueLimit (default 6)', async () => {
    const one = await get('/v1/home', { queueLimit: '1' });
    expect(items(one, 'queue', 'groups').length + items(one, 'queue', 'singles').length).toBe(1);
    const all = await get('/v1/home');
    expect(items(all, 'queue', 'groups').length + items(all, 'queue', 'singles').length).toBe(6);
    expect(errorCode(await get('/v1/home', { queueLimit: '21' }))).toBe('invalid_input');
  });

  it('get /v1/home without a pay cycle has no cycle spending', async () => {
    const home = await get('/v1/home', undefined, plain);
    expect(home.status).toBe(200);
    expect(field(home, 'safeToSpend', 'cycle')).toBeNull();
    expect(field(home, 'cycleSpending')).toBeNull();
  });

  it('get /v1/home carries the holdings Plan shows, so Home can show investments at their value (D-038)', async () => {
    const [home, plan] = await Promise.all([get('/v1/home'), get('/v1/plan')]);
    const holdings = items(home, 'holdings');
    expect(holdings.map((h) => field(h, 'name'))).toStrictEqual(['Sample gold coin']);
    expect(holdings).toStrictEqual(items(plan, 'holdings'));
    expect(holdings[0]).toMatchObject({
      kind: 'manual_asset',
      value: { minor: 12_500_000, currency: 'LKR', formatted: 'Rs 125,000.00' },
    });
    expect(field(await get('/v1/home', undefined, plain), 'holdings')).toStrictEqual([]);
  });

  it('get /v1/me is the profile, with trackFrom null until the owner picks a first day', async () => {
    const me = await get('/v1/me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({
      userId: seeded.user.userId,
      email: seeded.user.email,
      isDemo: false,
      trackFrom: null,
    });
  });

  it('get /v1/accounts is MCP get_balances: places, categories, income sources, people', async () => {
    const accounts = await get('/v1/accounts');
    expect(accounts.status).toBe(200);
    expect(names(accounts, 'accounts')).toStrictEqual(
      expect.arrayContaining(['ComBank savings', 'Sampath savings']),
    );
    expect(names(accounts, 'categories')).toStrictEqual(expect.arrayContaining(['Groceries', 'Eating out']));
    expect(names(accounts, 'incomeSources')).toContain('Salary');
    expect(names(accounts, 'people')).toStrictEqual(['Ama Perera', 'Kamal Silva', 'Nimal Fernando']);
  });

  it('get /v1/accounts gives each category, income source and person its systemRole', async () => {
    const accounts = await get('/v1/accounts');
    const roles = (list: string) =>
      Object.fromEntries(
        items(accounts, list).map((p) => [String(field(p, 'name')), field(p, 'systemRole')]),
      );
    expect(roles('categories')).toMatchObject({
      Uncategorised: 'uncategorised',
      'Cash, untracked': 'cash_untracked',
      'Bank fees': 'bank_fees',
      Groceries: null,
    });
    expect(roles('incomeSources')).toMatchObject({ Interest: 'interest', Salary: null });
    expect(roles('people')).toStrictEqual({
      'Ama Perera': null,
      'Kamal Silva': null,
      'Nimal Fernando': null,
    });
    const keys = ['categories', 'incomeSources', 'people'].flatMap((list) =>
      items(accounts, list).map((p) => keysOf(p).join(',')),
    );
    expect(new Set(keys)).toStrictEqual(new Set(['id,name,systemRole']));
  });

  it('get /v1/accounts is MCP get_balances exactly, plus systemRole on the named lists', async () => {
    const reply = await get('/v1/accounts');
    const mcp: unknown = await asUser(
      seeded.user,
      async (ctx) => TOOLS.get_balances.run(ctx, {}, defaultUseCases),
      { now: api.clock() },
    );
    const lists = ['categories', 'incomeSources', 'people'];
    const withoutRole = (list: string) =>
      items(reply, list).map((p) => ({ id: field(p, 'id'), name: field(p, 'name') }));
    expect(lists.map((list) => withoutRole(list))).toStrictEqual(lists.map((list) => items(mcp, list)));
    expect(placeIds(reply)).toStrictEqual(placeIds(mcp));
  });

  it('get /v1/accounts/:id is one place and its 20 most recent transactions', async () => {
    const id = ref(seeded, 'account:combank');
    const detail = await get(`/v1/accounts/${id}`);
    expect(detail.status).toBe(200);
    expect(field(detail, 'account', 'id')).toBe(id);
    const recent = items(detail, 'recent', 'items');
    expect(recent).toHaveLength(20);
    expect(new Set(recent.map((item) => field(item, 'account', 'id')))).toStrictEqual(new Set([id]));
  });

  it('get /v1/accounts/:id is not found for a category, an unknown id and a malformed id', async () => {
    const replies = await Promise.all([
      get(`/v1/accounts/${ref(seeded, 'category:groceries')}`),
      get(`/v1/accounts/${crypto.randomUUID()}`),
      get('/v1/accounts/12345'),
    ]);
    expect(replies.map((r) => [r.status, errorCode(r)])).toStrictEqual([
      [404, 'not_found'],
      [404, 'not_found'],
      [404, 'not_found'],
    ]);
  });

  it('get /v1/institutions lists the catalog exactly as core and its frozen fixture say (D-130)', async () => {
    const reply = await get('/v1/institutions');
    expect(reply.status).toBe(200);
    const combank = items(reply, 'institutions').find((i) => field(i, 'code') === 'combank');
    // The logo file changed (D-130); installed builds look logos up by code, never by this name.
    expect(combank).toStrictEqual({
      code: 'combank',
      name: 'Commercial Bank of Ceylon',
      shortCode: 'COMBANK',
      kind: 'bank',
      aliases: ['commercial', 'comb'],
      logo: 'combank.png',
      support: 'sms_and_statements',
    });
    expect(reply.body).toStrictEqual({ institutions: institutionViews() });
    expect(reply.body).toStrictEqual(institutionsFixture.response.body);
  });

  it('get /v1/transactions filters by state and kind lists and pages with the cursor', async () => {
    const first = await get('/v1/transactions', { state: 'confirmed', kind: 'purchase,refund', limit: '3' });
    expect(first.status).toBe(200);
    const page = items(first, 'items');
    expect(page.map((i) => field(i, 'state'))).toStrictEqual(['confirmed', 'confirmed', 'confirmed']);
    const cursor = text(first, 'nextCursor');
    const second = await get('/v1/transactions', {
      state: 'confirmed',
      kind: 'purchase,refund',
      limit: '3',
      cursor,
    });
    const firstIds = new Set(page.map((i) => field(i, 'id')));
    expect(items(second, 'items').filter((i) => firstIds.has(field(i, 'id')))).toStrictEqual([]);
  });

  it('get /v1/transactions searches, filters by kind and by amount', async () => {
    const cafe = await get('/v1/transactions', { search: 'sample cafe', limit: '50' });
    expect(items(cafe, 'items').length).toBeGreaterThanOrEqual(4);
    expect(items(cafe, 'items').every((i) => /sample cafe/iu.test(String(field(i, 'description'))))).toBe(
      true,
    );
    const refunds = await get('/v1/transactions', { kind: 'refund' });
    expect(new Set(items(refunds, 'items').map((i) => field(i, 'kind')))).toStrictEqual(new Set(['refund']));
    const big = await get('/v1/transactions', { minAbsMinor: '1000000' });
    expect(items(big, 'items').every((i) => Math.abs(Number(field(i, 'amount', 'minor'))) >= 1_000_000)).toBe(
      true,
    );
  });

  it('get /v1/transactions refuses unknown filters and values', async () => {
    const replies = await Promise.all([
      get('/v1/transactions', { state: 'pending' }),
      get('/v1/transactions', { sort: 'date' }),
      get('/v1/transactions', { limit: '201' }),
      get('/v1/transactions', { accountId: 'abc' }),
    ]);
    expect(replies.map((r) => `${r.status} ${errorCode(r)}`)).toStrictEqual([
      '400 invalid_input',
      '400 invalid_input',
      '400 invalid_input',
      '400 invalid_input',
    ]);
  });

  it('get /v1/transactions/:id shows the SMS and the statement row behind a purchase', async () => {
    const cafe = await get('/v1/transactions', { search: 'sample cafe', state: 'confirmed', limit: '1' });
    const id = text(items(cafe, 'items')[0], 'id');
    const detail = await get(`/v1/transactions/${id}`);
    expect(detail.status).toBe(200);
    const roles = items(detail, 'evidence').map((e) => field(e, 'role'));
    expect(roles).toStrictEqual(expect.arrayContaining(['sms', 'statement_row']));
    expect(items(detail, 'lines').length).toBeGreaterThanOrEqual(2);
    expect(errorCode(await get(`/v1/transactions/${crypto.randomUUID()}`))).toBe('not_found');
  });

  it('get /v1/questions lists groups first, singles, and progress (limit up to 200)', async () => {
    const queue = await get('/v1/questions', { limit: '200' });
    expect(queue.status).toBe(200);
    const groups = items(queue, 'groups').map((g) => [field(g, 'label'), field(g, 'count')]);
    expect(groups).toStrictEqual(
      expect.arrayContaining([
        ['SAMPLE CAFE', 4],
        ['SAMPLE SUPERMARKET', 2],
      ]),
    );
    expect(items(queue, 'singles').length).toBeGreaterThan(5);
    expect(field(queue, 'progress')).toMatchObject({ taught: 0, total: 2 });
  });

  it('get /v1/rules, /v1/people, /v1/devices and /v1/agents list the owner’s own', async () => {
    const [rules, people, devices, agents] = await Promise.all([
      get('/v1/rules'),
      get('/v1/people'),
      get('/v1/devices'),
      get('/v1/agents'),
    ]);
    expect(items(rules, 'rules').map((r) => field(r, 'id'))).toContain(seeded.refs['rule:rides']);
    expect(items(people, 'people').map((p) => field(p, 'name'))).toHaveLength(3);
    expect(items(devices, 'devices').map((d) => field(d, 'id'))).toStrictEqual([seeded.refs['device:seed']]);
    expect(items(agents, 'grants').map((g) => field(g, 'id'))).toStrictEqual([seeded.refs['grant:seed']]);
  });

  it('get /v1/imports is the import status; GET /v1/imports/:id one import', async () => {
    const status = await get('/v1/imports', { limit: '100' });
    const imports = items(status, 'imports');
    expect(imports.map((i) => field(i, 'status'))).toStrictEqual(['reconciled', 'reconciled']);
    expect(items(status, 'accounts')).toHaveLength(2);
    const id = text(imports[0], 'importId');
    const one = await get(`/v1/imports/${id}`);
    expect(one.body).toStrictEqual(imports[0]);
  });

  it('get /v1/plan is the plan with Safe to spend, goals and holdings', async () => {
    const plan = await get('/v1/plan');
    expect(plan.status).toBe(200);
    expect(items(plan, 'plan', 'caps').map((c) => field(c, 'name'))).toStrictEqual(['Groceries']);
    expect(items(plan, 'goals').map((g) => field(g, 'name'))).toStrictEqual(['Sample laptop']);
    expect(items(plan, 'holdings').map((h) => field(h, 'name'))).toStrictEqual(['Sample gold coin']);
    expect(field(plan, 'safeToSpend', 'provisional')).toBe(false);
  });

  it('get /v1/spending groups a period by merchant, and takes booleans as true/false', async () => {
    const spending = await get('/v1/spending', {
      from: '2026-11-01',
      to: '2026-11-30',
      groupBy: 'merchant',
      includeProjects: 'true',
    });
    expect(spending.status).toBe(200);
    expect(spending.body).toMatchObject({ from: '2026-11-01', to: '2026-11-30', currency: 'LKR' });
    expect(items(spending, 'groups').map((g) => field(g, 'label'))).toContain('SAMPLE CAFE');
    expect(errorCode(await get('/v1/spending', { includeProjects: 'yes' }))).toBe('invalid_input');
  });

  it('get /v1/audit pages the owner’s audit log', async () => {
    const reply = await get('/v1/audit', { limit: '5' });
    expect(reply.status).toBe(200);
    expect(Array.isArray(field(reply, 'entries'))).toBe(true);
    expect(errorCode(await get('/v1/audit', { before: '0' }))).toBe('invalid_input');
  });

  it('writes no audit row for any read', async () => {
    const before = await appAudit(seeded.user);
    await Promise.all(
      ['/v1/home', '/v1/me', '/v1/accounts', '/v1/questions', '/v1/plan', '/v1/agents', '/v1/audit'].map(
        async (path) => get(path),
      ),
    );
    await expect(appAudit(seeded.user)).resolves.toStrictEqual(before);
  });
});
