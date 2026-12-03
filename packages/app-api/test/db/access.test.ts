/**
 * APNs push tokens (nett.apns_tokens through POST/DELETE /v1/push-tokens) and the demo workspace:
 * register, refresh, link to a device, the 10-token limit, a token moving to whoever registered
 * it last, idempotent removal, and every refusal the web makes in the demo (devices, push, agent
 * tokens). Plain synthetic users; each test makes its own.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { createDevice } from '@nett/server/access.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApi, appAudit, errorCode, field } from './kit.ts';

/** A synthetic APNs token: 64 hex characters from one byte value. */
function apnsToken(byte: number): string {
  return byte.toString(16).padStart(2, '0').repeat(32);
}

interface TokenRow {
  owner_id: string;
  token: string;
  environment: string;
  device_id: string | null;
}

async function tokenRows(...users: TestUser[]): Promise<TokenRow[]> {
  const rows = await testSql()<TokenRow[]>`
    select owner_id, token, environment, device_id from nett.apns_tokens
    where owner_id = any(${users.map((u) => u.userId)}::uuid[]) order by owner_id, token`;
  return [...rows];
}

/** 'ok' or the SQLSTATE the promise failed with. */
async function outcomeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    const code: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : null;
    return typeof code === 'string' ? code : 'error';
  }
}

describe('push tokens and the demo workspace', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function user(label: string): Promise<TestUser> {
    const created = await createTestUser(label);
    users.push(created);
    return created;
  }

  it('registers a token (204), lower-cased, and refreshes it in place', async () => {
    const api = await appApi();
    const me = await user('app-push-reg');
    const token = apnsToken(171);
    const first = await api.call(me, 'POST', '/v1/push-tokens', {
      body: { token: token.toUpperCase(), environment: 'development' },
    });
    expect(first.status).toBe(204);
    const again = await api.call(me, 'POST', '/v1/push-tokens', {
      body: { token, environment: 'production' },
    });
    expect(again.status).toBe(204);
    await expect(tokenRows(me)).resolves.toStrictEqual([
      { owner_id: me.userId, token, environment: 'production', device_id: null },
    ]);
    const audit = await appAudit(me);
    const rows = audit.map((r) => `${r.action} ${r.outcome} ${String(r.target_type)}`);
    expect(rows).toStrictEqual(['app.register_push ok apns_token', 'app.register_push ok apns_token']);
  });

  it('links the token to the caller’s own device, never another user’s', async () => {
    const api = await appApi();
    const me = await user('app-push-device');
    const other = await user('app-push-device-other');
    const mine = await asUser(me, async (ctx) => createDevice(ctx, 'Sample iPhone'));
    const theirs = await asUser(other, async (ctx) => createDevice(ctx, 'Other iPhone'));
    const linked = await api.call(me, 'POST', '/v1/push-tokens', {
      body: { token: apnsToken(1), environment: 'production', deviceId: mine.item.id },
    });
    expect(linked.status).toBe(204);
    const foreign = await api.call(me, 'POST', '/v1/push-tokens', {
      body: { token: apnsToken(2), environment: 'production', deviceId: theirs.item.id },
    });
    expect(`${foreign.status} ${errorCode(foreign)}`).toBe('404 not_found');
    await expect(tokenRows(me)).resolves.toStrictEqual([
      { owner_id: me.userId, token: apnsToken(1), environment: 'production', device_id: mine.item.id },
    ]);
  });

  it('allows ten tokens per user and refuses an eleventh (409); refreshing one of the ten still works', async () => {
    const api = await appApi();
    const me = await user('app-push-limit');
    for (let i = 0; i < 10; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- ten phones, one after the other
      await api.call(me, 'POST', '/v1/push-tokens', {
        body: { token: apnsToken(i), environment: 'production' },
      });
    }
    const eleventh = await api.call(me, 'POST', '/v1/push-tokens', {
      body: { token: apnsToken(10), environment: 'production' },
    });
    expect(`${eleventh.status} ${errorCode(eleventh)}`).toBe('409 conflict');
    const refresh = await api.call(me, 'POST', '/v1/push-tokens', {
      body: { token: apnsToken(3), environment: 'development' },
    });
    expect(refresh.status).toBe(204);
    await expect(tokenRows(me)).resolves.toHaveLength(10);
  });

  it('moves a token to whoever registered it last (a phone that changed accounts)', async () => {
    const api = await appApi();
    const first = await user('app-push-move-a');
    const second = await user('app-push-move-b');
    const token = apnsToken(94);
    await api.call(first, 'POST', '/v1/push-tokens', { body: { token, environment: 'production' } });
    await api.call(second, 'POST', '/v1/push-tokens', { body: { token, environment: 'production' } });
    await expect(tokenRows(first, second)).resolves.toStrictEqual([
      { owner_id: second.userId, token, environment: 'production', device_id: null },
    ]);
  });

  it('removes only the caller’s own token, idempotently; a malformed token is invalid', async () => {
    const api = await appApi();
    const me = await user('app-push-del');
    const other = await user('app-push-del-other');
    await api.call(other, 'POST', '/v1/push-tokens', {
      body: { token: apnsToken(7), environment: 'production' },
    });
    await api.call(me, 'POST', '/v1/push-tokens', {
      body: { token: apnsToken(8), environment: 'production' },
    });
    const replies = await Promise.all([
      api.call(me, 'DELETE', `/v1/push-tokens/${apnsToken(8).toUpperCase()}`),
      api.call(me, 'DELETE', `/v1/push-tokens/${apnsToken(8)}`),
      api.call(me, 'DELETE', `/v1/push-tokens/${apnsToken(7)}`),
      api.call(me, 'DELETE', '/v1/push-tokens/not-hex'),
    ]);
    expect(replies.map((r) => `${r.status} ${errorCode(r)}`)).toStrictEqual([
      '204 ',
      '204 ',
      '204 ',
      '400 invalid_input',
    ]);
    await expect(tokenRows(me, other)).resolves.toStrictEqual([
      { owner_id: other.userId, token: apnsToken(7), environment: 'production', device_id: null },
    ]);
  });

  it('refuses devices, push tokens and agent tokens in the demo workspace (403), as the web does', async () => {
    const api = await appApi();
    const demo = await user('app-demo');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
    const replies = await Promise.all([
      api.call(demo, 'POST', '/v1/devices', { body: { name: 'iPhone 14 Pro' } }),
      api.call(demo, 'POST', '/v1/push-tokens', { body: { token: apnsToken(9), environment: 'production' } }),
      api.call(demo, 'POST', '/v1/agent-tokens', { body: { name: 'Sample agent', scope: 'read' } }),
    ]);
    expect(replies.map((r) => `${r.status} ${errorCode(r)}`)).toStrictEqual([
      '403 permission_denied',
      '403 permission_denied',
      '403 permission_denied',
    ]);
    await expect(tokenRows(demo)).resolves.toStrictEqual([]);
    const audit = await appAudit(demo);
    const rows = audit.map((r) => `${r.action} ${r.outcome}`).toSorted();
    expect(rows).toStrictEqual([
      'app.create_agent_token denied',
      'app.create_device denied',
      'app.register_push denied',
    ]);
  });

  it('still lets the demo read, and says it is the demo', async () => {
    const api = await appApi();
    const demo = await user('app-demo-read');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
    const [me, home] = await Promise.all([
      api.call(demo, 'GET', '/v1/me'),
      api.call(demo, 'GET', '/v1/home'),
    ]);
    expect(field(me, 'isDemo')).toBe(true);
    expect(field(home, 'profile', 'isDemo')).toBe(true);
  });

  it('cannot register a token for someone else by writing the table directly (RLS)', async () => {
    const me = await user('app-push-rls');
    const other = await user('app-push-rls-other');
    const outcome = await outcomeOf(
      asUser(me, async (ctx) => {
        await ctx.tx`insert into nett.apns_tokens (owner_id, token, environment)
                     values (${other.userId}, ${apnsToken(4)}, 'production')`;
      }),
    );
    // The guard trigger refuses first (it cannot see the other owner's profile); RLS would too.
    expect(outcome).toBe('42501');
    await expect(tokenRows(other)).resolves.toStrictEqual([]);
  });
});
