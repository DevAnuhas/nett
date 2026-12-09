/**
 * Every write endpoint except questions and files (questions.test.ts, files.test.ts): the result,
 * the audit row (`app.<name>`, actor web / 'Nett for iPhone', a target, count-only detail) and the
 * refusals that matter. Each test seeds its own user, so the tests share no state.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { upsertOAuthGrant } from '@nett/server/access.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { INSTANT, appApi, appAudit, auditRows, errorCode, field, items, text, tickingClock } from './kit.ts';
import type { Api } from './kit.ts';
import { API_START, seedLightUser, seedRichUser } from './seed.ts';
import type { Seeded } from './seed.ts';

interface Setup {
  seeded: Seeded;
  api: Api;
}

function ref(s: Setup, name: string): string {
  const value = s.seeded.refs[name];
  if (value === undefined) throw new Error(`no ref ${name}`);
  return value;
}

/** The app's audit rows for one action, as `outcome target_type detail`. */
async function audits(s: Setup, action: string): Promise<string[]> {
  const rows = await appAudit(s.seeded.user);
  return rows
    .filter((r) => r.action === action)
    .map((r) => `${r.outcome} ${r.target_type ?? '-'} ${JSON.stringify(r.detail)}`);
}

describe('app API writes', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string, kind: 'light' | 'rich' = 'light'): Promise<Setup> {
    const seeded = await (kind === 'rich' ? seedRichUser(label) : seedLightUser(label));
    users.push(seeded.user);
    return { seeded, api: await appApi({ now: tickingClock(API_START) }) };
  }

  it('patch /v1/me changes settings, audited as app.update_profile', async () => {
    const s = await setup('app-w-me');
    const reply = await s.api.call(s.seeded.user, 'PATCH', '/v1/me', {
      body: { digestHour: 21, displayName: ' Sam ', pushThresholdMajor: 2500, cashCheckWeekday: 3 },
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      digestHour: 21,
      displayName: 'Sam',
      pushThresholdMajor: 2500,
      cashCheckWeekday: 3,
    });
    const rows = await appAudit(s.seeded.user);
    expect(rows.map((r) => [r.action, r.outcome, r.actor_type, r.actor_label])).toStrictEqual([
      ['app.update_profile', 'ok', 'web', 'Nett for iPhone'],
    ]);
  });

  it('patch /v1/me refuses bad input and audits the refusal without the input', async () => {
    const s = await setup('app-w-me-bad');
    const replies = await Promise.all([
      s.api.call(s.seeded.user, 'PATCH', '/v1/me', { body: { digestHour: 24 } }),
      s.api.call(s.seeded.user, 'PATCH', '/v1/me', { body: {} }),
      s.api.call(s.seeded.user, 'PATCH', '/v1/me', { body: { timeZone: 'Asia/Colombo' } }),
    ]);
    expect(replies.map((r) => `${r.status} ${errorCode(r)}`)).toStrictEqual([
      '400 invalid_input',
      '400 invalid_input',
      '400 invalid_input',
    ]);
    await expect(audits(s, 'app.update_profile')).resolves.toStrictEqual([
      'error - {"error":"invalid_input"}',
      'error - {"error":"invalid_input"}',
      'error - {"error":"invalid_input"}',
    ]);
  });

  it('post /v1/accounts creates a place; the same name again is a conflict', async () => {
    const s = await setup('app-w-account');
    const body = {
      kind: 'credit_card',
      name: 'Sample card',
      currency: 'LKR',
      bankCode: 'sampath',
      aliases: [{ kind: 'card_last4', value: '4321' }],
    };
    const created = await s.api.call(s.seeded.user, 'POST', '/v1/accounts', { body });
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({ kind: 'credit_card', name: 'Sample card', bankCode: 'sampath' });
    const again = await s.api.call(s.seeded.user, 'POST', '/v1/accounts', { body });
    expect(`${again.status} ${errorCode(again)}`).toBe('409 conflict');
    await expect(audits(s, 'app.create_account')).resolves.toStrictEqual([
      'ok account {}',
      'error - {"error":"conflict"}',
    ]);
  });

  it('refuses a card network on a card, created or re-filed, and leaves the card as it was (D-130)', async () => {
    const s = await setup('app-w-card-network');
    const created = await s.api.call(s.seeded.user, 'POST', '/v1/accounts', {
      body: {
        kind: 'credit_card',
        name: 'Sample ComBank card',
        currency: 'LKR',
        bankCode: 'combank',
        aliases: [{ kind: 'card_last4', value: '7319' }],
      },
    });
    const card = text(created, 'id');
    const asNetwork = await s.api.call(s.seeded.user, 'POST', '/v1/accounts', {
      body: { kind: 'credit_card', name: 'Sample Visa card', currency: 'LKR', bankCode: 'visa' },
    });
    const refiled = await s.api.call(s.seeded.user, 'PATCH', `/v1/accounts/${card}`, {
      body: { bankCode: 'visa' },
    });
    expect([asNetwork, refiled].map((r) => `${r.status} ${errorCode(r)}`)).toStrictEqual([
      '400 invalid_input',
      '400 invalid_input',
    ]);
    const rows = await asUser(
      s.seeded.user,
      async (ctx) =>
        ctx.tx<{ place: string | null; kind: string; value: string; alias: string | null }[]>`
        select a.bank_code as place, al.kind, al.value, al.bank_code as alias
        from nett.accounts a join nett.account_aliases al on al.account_id = a.id
        where a.id = ${card}`,
    );
    expect(rows.map((r) => [r.place, r.kind, r.value, r.alias])).toStrictEqual([
      ['combank', 'card_last4', '7319', 'combank'],
    ]);
  });

  it('patch /v1/accounts/:id renames; aliases and archive answer 204', async () => {
    const s = await setup('app-w-account-edit');
    const wallet = ref(s, 'account:wallet');
    const renamed = await s.api.call(s.seeded.user, 'PATCH', `/v1/accounts/${wallet}`, {
      body: { name: 'Sample travel wallet', isSpendable: false },
    });
    expect(renamed.body).toMatchObject({ id: wallet, name: 'Sample travel wallet', isSpendable: false });
    const alias = await s.api.call(s.seeded.user, 'POST', `/v1/accounts/${ref(s, 'person:ama')}/aliases`, {
      body: { kind: 'payee_pattern', value: 'A PERERA' },
    });
    expect(alias.status).toBe(204);
    const empty = await s.api.call(s.seeded.user, 'PATCH', `/v1/accounts/${wallet}`, { body: {} });
    expect(errorCode(empty)).toBe('invalid_input');
    await expect(audits(s, 'app.add_alias')).resolves.toStrictEqual(['ok account {}']);
  });

  it('post /v1/accounts/:id/aliases refuses an alias another place has (409)', async () => {
    const s = await setup('app-w-alias-taken');
    const reply = await s.api.call(
      s.seeded.user,
      'POST',
      `/v1/accounts/${ref(s, 'account:combank')}/aliases`,
      {
        body: { kind: 'payee_pattern', value: 'KAMAL SILVA' },
      },
    );
    expect(`${reply.status} ${errorCode(reply)}`).toBe('409 conflict');
  });

  it('post /v1/accounts/:id/archive archives an empty place, refuses one holding money', async () => {
    const s = await setup('app-w-archive');
    const empty = await s.api.call(s.seeded.user, 'POST', '/v1/accounts', {
      body: { kind: 'wallet', name: 'Sample empty wallet', currency: 'LKR', bankCode: 'genie' },
    });
    const archived = await s.api.call(s.seeded.user, 'POST', `/v1/accounts/${text(empty, 'id')}/archive`);
    expect(archived.status).toBe(204);
    expect(archived.body).toBeNull();
    const full = await s.api.call(s.seeded.user, 'POST', `/v1/accounts/${ref(s, 'account:wallet')}/archive`);
    expect(`${full.status} ${errorCode(full)}`).toBe('400 invalid_input');
    await expect(audits(s, 'app.archive_account')).resolves.toStrictEqual([
      'ok account {}',
      'error - {"error":"invalid_input"}',
    ]);
  });

  it('post /v1/transactions adds a manual entry (source forced manual), PATCH edits it, void voids it', async () => {
    const s = await setup('app-w-txn');
    const added = await s.api.call(s.seeded.user, 'POST', '/v1/transactions', {
      body: {
        amount: { minor: 85_000, currency: 'LKR' },
        direction: 'out',
        description: 'Sample lunch',
        categoryId: ref(s, 'category:eating-out'),
        source: 'agent',
      },
    });
    expect(added.body).toMatchObject({
      source: 'manual',
      description: 'Sample lunch',
      counterpartLabel: 'Eating out',
    });
    const id = text(added, 'id');
    const edited = await s.api.call(s.seeded.user, 'PATCH', `/v1/transactions/${id}`, {
      body: {
        description: 'Sample dinner',
        classify: { type: 'categorize', categoryId: ref(s, 'category:groceries') },
      },
    });
    expect(edited.body).toMatchObject({ id, description: 'Sample dinner', counterpartLabel: 'Groceries' });
    const voided = await s.api.call(s.seeded.user, 'POST', `/v1/transactions/${id}/void`, {
      body: { reason: 'Entered twice' },
    });
    expect(voided.status).toBe(204);
    const after = await s.api.call(s.seeded.user, 'GET', `/v1/transactions/${id}`);
    expect(after.body).toMatchObject({ state: 'void', voidReason: 'Entered twice' });
  });

  it('audits add, edit and void against the transaction', async () => {
    const s = await setup('app-w-txn-audit');
    const added = await s.api.call(s.seeded.user, 'POST', '/v1/transactions', {
      body: { amount: { minor: 12_000, currency: 'LKR' }, direction: 'out', description: 'Sample tea' },
    });
    const id = text(added, 'id');
    await s.api.call(s.seeded.user, 'PATCH', `/v1/transactions/${id}`, { body: { note: 'with a friend' } });
    await s.api.call(s.seeded.user, 'POST', `/v1/transactions/${id}/void`, {
      body: { reason: 'Never paid' },
    });
    const rows = await auditRows(s.seeded.user, (r) => [r.action, r.target_type, r.target_id]);
    expect(rows).toStrictEqual([
      ['app.add_transaction', 'transaction', id],
      ['app.edit_transaction', 'transaction', id],
      ['app.void_transaction', 'transaction', id],
    ]);
  });

  it('refuses to void a transaction the statement confirms (409) and edits of unknown ones (404)', async () => {
    const s = await setup('app-w-void-confirmed', 'rich');
    const confirmed = await s.api.call(s.seeded.user, 'GET', '/v1/transactions', {
      query: { state: 'confirmed', search: 'sample cafe', limit: '1' },
    });
    const id = text(field(confirmed, 'items', 0), 'id');
    const voided = await s.api.call(s.seeded.user, 'POST', `/v1/transactions/${id}/void`, {
      body: { reason: 'Mistake' },
    });
    expect(`${voided.status} ${errorCode(voided)}`).toBe('409 conflict');
    const unknown = await s.api.call(s.seeded.user, 'PATCH', `/v1/transactions/${crypto.randomUUID()}`, {
      body: { description: 'x' },
    });
    expect(`${unknown.status} ${errorCode(unknown)}`).toBe('404 not_found');
  });

  it('post /v1/cash-counts records a count and posts the gap', async () => {
    const s = await setup('app-w-cash');
    const reply = await s.api.call(s.seeded.user, 'POST', '/v1/cash-counts', {
      body: { countedMinor: 300_000 },
    });
    expect(reply.status).toBe(200);
    // Nothing was counted before: the whole count is money that turned up (a negative gap).
    expect(reply.body).toMatchObject({
      expected: { minor: 0, currency: 'LKR' },
      counted: { minor: 300_000, currency: 'LKR', formatted: 'Rs 3,000.00' },
      gap: { minor: -300_000, currency: 'LKR' },
    });
    await expect(audits(s, 'app.record_cash_count')).resolves.toStrictEqual(['ok cash_count {}']);
  });

  it('post /v1/people/settle records money from a person as a TransactionDetail', async () => {
    const s = await setup('app-w-settle');
    const reply = await s.api.call(s.seeded.user, 'POST', '/v1/people/settle', {
      body: {
        personId: ref(s, 'person:ama'),
        amount: { minor: 200_000, currency: 'LKR' },
        direction: 'they_paid_me',
        accountId: ref(s, 'account:cash'),
        date: '2026-11-30',
      },
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ purchaseDate: '2026-11-30', amount: { minor: 200_000 } });
    expect(reply.body).not.toHaveProperty('transaction');
    await expect(audits(s, 'app.settle_person')).resolves.toStrictEqual(['ok transaction {}']);
  });

  it('post /v1/plan sets one section and answers the PlanView itself', async () => {
    const s = await setup('app-w-plan');
    const reply = await s.api.call(s.seeded.user, 'POST', '/v1/plan', {
      body: { section: 'reserved', amountMinor: 2_500_000 },
    });
    expect(reply.body).toMatchObject({
      reserved: { minor: 2_500_000, currency: 'LKR', formatted: 'Rs 25,000.00' },
    });
    const misspelt = await s.api.call(s.seeded.user, 'POST', '/v1/plan', {
      body: { section: 'reserved', amount: 1 },
    });
    expect(errorCode(misspelt)).toBe('invalid_input');
    await expect(audits(s, 'app.set_plan')).resolves.toStrictEqual([
      'ok - {}',
      'error - {"error":"invalid_input"}',
    ]);
  });

  it('post /v1/devices creates a device token once; DELETE revokes it (204)', async () => {
    const s = await setup('app-w-device');
    const created = await s.api.call(s.seeded.user, 'POST', '/v1/devices', {
      body: { name: ' iPhone 14 Pro ' },
    });
    expect(created.body).toMatchObject({ item: { name: 'iPhone 14 Pro', revokedAt: null } });
    expect(text(created, 'token')).toMatch(/^nett_dev_[0-9A-Za-z]{32}$/u);
    const id = text(created, 'item', 'id');
    const revoked = await s.api.call(s.seeded.user, 'DELETE', `/v1/devices/${id}`);
    expect(revoked.status).toBe(204);
    const devices = await s.api.call(s.seeded.user, 'GET', '/v1/devices');
    // Revoked devices are listed last.
    expect(field(devices, 'devices', 1, 'id')).toBe(id);
    expect(text(devices, 'devices', 1, 'revokedAt')).toMatch(INSTANT);
  });

  it('post /v1/agent-tokens creates a token (audited with its scope); DELETE revokes it', async () => {
    const s = await setup('app-w-agent');
    const created = await s.api.call(s.seeded.user, 'POST', '/v1/agent-tokens', {
      body: { name: 'Sample agent', scope: 'read', expiresInDays: 30 },
    });
    expect(created.body).toMatchObject({
      item: { name: 'Sample agent', scope: 'read' },
    });
    expect(text(created, 'token')).toMatch(/^nett_pat_/u);
    const revoked = await s.api.call(
      s.seeded.user,
      'DELETE',
      `/v1/agent-tokens/${text(created, 'item', 'id')}`,
    );
    expect(revoked.status).toBe(204);
    await expect(audits(s, 'app.create_agent_token')).resolves.toStrictEqual([
      'ok agent_token {"scope":"read"}',
    ]);
  });

  it('delete /v1/oauth-grants/:id revokes an agent connection', async () => {
    const s = await setup('app-w-grant');
    const grant = await asUser(s.seeded.user, async (ctx) =>
      upsertOAuthGrant(ctx, {
        clientId: `sample-client-${crypto.randomUUID()}`,
        clientName: 'Sample',
        scope: 'read',
      }),
    );
    const revoked = await s.api.call(s.seeded.user, 'DELETE', `/v1/oauth-grants/${grant.id}`);
    expect(revoked.status).toBe(204);
    const agents = await s.api.call(s.seeded.user, 'GET', '/v1/agents');
    expect(field(agents, 'grants', 0, 'id')).toBe(grant.id);
    expect(text(agents, 'grants', 0, 'revokedAt')).toMatch(INSTANT);
    await expect(audits(s, 'app.revoke_grant')).resolves.toStrictEqual(['ok oauth_grant {}']);
  });

  it('get /v1/audit pages through the app’s own rows with before', async () => {
    const s = await setup('app-w-audit');
    for (const hour of [18, 19, 20]) {
      // oxlint-disable-next-line no-await-in-loop -- three writes, one after the other
      await s.api.call(s.seeded.user, 'PATCH', '/v1/me', { body: { digestHour: hour } });
    }
    const page = await s.api.call(s.seeded.user, 'GET', '/v1/audit', { query: { limit: '2' } });
    const ids = items(page, 'entries').map((e) => field(e, 'id'));
    expect(ids).toHaveLength(2);
    const next = await s.api.call(s.seeded.user, 'GET', '/v1/audit', {
      query: { limit: '2', before: String(ids.at(-1)) },
    });
    expect(field(next, 'entries', 0)).toMatchObject({
      action: 'app.update_profile',
      actorType: 'web',
      actorLabel: 'Nett for iPhone',
    });
  });

  it('records the session id as the audit actor id', async () => {
    const user = await createTestUser('app-w-session');
    users.push(user);
    const api = await appApi();
    const { token, sessionId } = await api.signIn(user);
    const res = await api.handler(
      new Request('http://localhost/app/v1/me', {
        method: 'PATCH',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ digestHour: 7 }),
      }),
    );
    expect(res.status).toBe(200);
    const [row] = await testSql()<{ actor_id: string | null }[]>`
      select actor_id from nett.audit_log where owner_id = ${user.userId} and action = 'app.update_profile'`;
    expect(row?.actor_id).toBe(sessionId);
  });
});
