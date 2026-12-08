/**
 * APNs push tokens (nett.apns_tokens through POST/DELETE /v1/push-tokens) and the demo workspace:
 * register, refresh, link to a device, the 10-token limit, a token moving to whoever registered
 * it last, idempotent removal, and every refusal the web makes in the demo (devices, push, agent
 * tokens). Plain synthetic users and fresh random tokens (kit.ts apnsToken); each test makes its own.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { createDevice } from '@nett/server/access.ts';
import {
  asUser,
  createTestUser,
  deleteAsAuth,
  deleteTestUsers,
  supabaseAdminSql,
  testSql,
} from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import {
  apnsToken as randomApnsToken,
  appApi,
  appAudit,
  buildRequest,
  endSessions,
  errorCode,
  field,
} from './kit.ts';
import { registerPushToken } from '../../src/push-tokens.ts';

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
  const fixtureTokens: string[] = [];

  function apnsToken(): string {
    const token = randomApnsToken();
    fixtureTokens.push(token);
    return token;
  }

  afterAll(async () => {
    await deleteTestUsers(...users);
    const admin = supabaseAdminSql();
    try {
      await admin`delete from nett.apns_registration_fences
        where token_hash in (select sha256(convert_to(token, 'UTF8')) from unnest(${fixtureTokens}::text[]) as token)`;
    } finally {
      await admin.end({ timeout: 5 });
    }
  });

  async function user(label: string): Promise<TestUser> {
    const created = await createTestUser(label);
    users.push(created);
    return created;
  }

  it('registers a token (204), lower-cased, and refreshes it in place', async () => {
    const api = await appApi();
    const me = await user('app-push-reg');
    const token = apnsToken();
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
    const [linkedToken, foreignToken] = [apnsToken(), apnsToken()];
    const linked = await api.call(me, 'POST', '/v1/push-tokens', {
      body: { token: linkedToken, environment: 'production', deviceId: mine.item.id },
    });
    expect(linked.status).toBe(204);
    const foreign = await api.call(me, 'POST', '/v1/push-tokens', {
      body: { token: foreignToken, environment: 'production', deviceId: theirs.item.id },
    });
    expect(`${foreign.status} ${errorCode(foreign)}`).toBe('404 not_found');
    await expect(tokenRows(me)).resolves.toStrictEqual([
      { owner_id: me.userId, token: linkedToken, environment: 'production', device_id: mine.item.id },
    ]);
  });

  it('allows ten tokens per user and refuses an eleventh (409); refreshing one of the ten still works', async () => {
    const api = await appApi();
    const me = await user('app-push-limit');
    const tokens = Array.from({ length: 11 }, () => apnsToken());
    for (const token of tokens.slice(0, 10)) {
      // oxlint-disable-next-line no-await-in-loop -- ten phones, one after the other
      await api.call(me, 'POST', '/v1/push-tokens', { body: { token, environment: 'production' } });
    }
    const eleventh = await api.call(me, 'POST', '/v1/push-tokens', {
      body: { token: tokens[10], environment: 'production' },
    });
    expect(`${eleventh.status} ${errorCode(eleventh)}`).toBe('409 conflict');
    const refresh = await api.call(me, 'POST', '/v1/push-tokens', {
      body: { token: tokens[3], environment: 'development' },
    });
    expect(refresh.status).toBe(204);
    await expect(tokenRows(me)).resolves.toHaveLength(10);
  });

  it('moves a token to the newer sign-in on a phone that changed accounts', async () => {
    const api = await appApi();
    const first = await user('app-push-move-a');
    const second = await user('app-push-move-b');
    const token = apnsToken();
    await api.call(first, 'POST', '/v1/push-tokens', { body: { token, environment: 'production' } });
    await api.call(second, 'POST', '/v1/push-tokens', { body: { token, environment: 'production' } });
    await expect(tokenRows(first, second)).resolves.toStrictEqual([
      { owner_id: second.userId, token, environment: 'production', device_id: null },
    ]);
  });

  it('preserves the newer binding across a delayed registration and a legacy writer', async () => {
    const api = await appApi();
    const first = await user('app-push-stale');
    const second = await user('app-push-current');
    await api.tokenFor(first);
    const token = apnsToken();
    const current = await api.call(second, 'POST', '/v1/push-tokens', {
      body: { token, environment: 'production' },
    });
    const delayed = await api.call(first, 'POST', '/v1/push-tokens', {
      body: { token, environment: 'development' },
    });
    const legacy = await outcomeOf(
      asUser(first, async ({ tx }) => {
        await tx`insert into nett.apns_tokens (owner_id, token, environment)
               values (${first.userId}, ${token}, 'development')`;
      }),
    );
    expect([current.status, delayed.status, legacy]).toStrictEqual([204, 403, '42501']);
    await expect(tokenRows(first, second)).resolves.toStrictEqual([
      { owner_id: second.userId, token, environment: 'production', device_id: null },
    ]);
  });

  it('checks sign-in liveness in the write, including after successful authentication', async () => {
    const api = await appApi();
    const me = await user('app-push-ended');
    const { sessionId } = await api.signIn(me);
    await endSessions(me);
    const result = await outcomeOf(
      asUser(
        me,
        async (ctx) =>
          registerPushToken(ctx, {
            token: apnsToken(),
            environment: 'production',
          }),
        { actor: { type: 'web', userId: me.userId, id: sessionId } },
      ),
    );
    expect(result).toBe('42501');
    await expect(tokenRows(me)).resolves.toStrictEqual([]);
  });

  it('keeps a new same-owner binding when an earlier sign-in later unregisters', async () => {
    const api = await appApi();
    const me = await user('app-push-same-owner');
    const old = await api.signIn(me);
    const replacement = await api.signIn(me);
    const token = apnsToken();
    const path = `/v1/push-tokens/${token}`;
    const current = await api.handler(
      buildRequest(replacement.token, 'POST', '/v1/push-tokens', {
        body: { token, environment: 'production' },
      }),
    );
    const delayed = await api.handler(buildRequest(old.token, 'DELETE', path));
    expect([current.status, delayed.status]).toStrictEqual([204, 204]);
    await expect(tokenRows(me)).resolves.toHaveLength(1);
    const removed = await api.handler(buildRequest(replacement.token, 'DELETE', path));
    expect(removed.status).toBe(204);
    await expect(tokenRows(me)).resolves.toStrictEqual([]);
  });

  it('remembers the ordering of a retired binding across sign-out and a phone account change', async () => {
    const api = await appApi();
    const first = await user('app-push-retired-first');
    const second = await user('app-push-retired-second');
    const third = await user('app-push-retired-third');
    await api.tokenFor(first);
    const token = apnsToken();
    const body = { token, environment: 'production' };
    const bound = await api.call(second, 'POST', '/v1/push-tokens', { body });
    const removed = await api.call(second, 'DELETE', `/v1/push-tokens/${token}`);
    const delayed = await api.call(first, 'POST', '/v1/push-tokens', { body });
    const retired = await api.call(second, 'POST', '/v1/push-tokens', { body });
    const newSignIn = await api.call(third, 'POST', '/v1/push-tokens', { body });
    expect([bound.status, removed.status, delayed.status, retired.status, newSignIn.status]).toStrictEqual([
      204, 204, 403, 403, 204,
    ]);
    await expect(tokenRows(first, second, third)).resolves.toStrictEqual([
      { owner_id: third.userId, token, environment: 'production', device_id: null },
    ]);
  });

  it('lets the newer sign-in remove its previous binding before registering the same token', async () => {
    const api = await appApi();
    const me = await user('app-push-pending-removal');
    const token = apnsToken();
    const body = { token, environment: 'production' };
    const bound = await api.call(me, 'POST', '/v1/push-tokens', { body });
    await asUser(me, async ({ tx }) => tx`delete from nett.apns_tokens where token = ${token}`);
    await expect(tokenRows(me)).resolves.toHaveLength(1);
    const current = await api.signIn(me);
    const path = `/v1/push-tokens/${token}`;
    const query = { prior: 'true' };
    const removed = await api.handler(buildRequest(current.token, 'DELETE', path, { query }));
    await expect(tokenRows(me)).resolves.toStrictEqual([]);
    const again = await api.handler(buildRequest(current.token, 'POST', '/v1/push-tokens', { body }));
    const delayed = await api.handler(buildRequest(current.token, 'DELETE', path, { query }));
    expect([bound.status, removed.status, again.status, delayed.status]).toStrictEqual([204, 204, 204, 204]);
    await expect(tokenRows(me)).resolves.toHaveLength(1);
  });

  it('preserves the latest registration order across Auth account deletion', async () => {
    const api = await appApi();
    const first = await user('app-push-delete-first');
    const second = await user('app-push-delete-second');
    await api.tokenFor(first);
    const token = apnsToken();
    const body = { token, environment: 'production' };
    const bound = await api.call(second, 'POST', '/v1/push-tokens', { body });
    const admin = supabaseAdminSql();
    try {
      await deleteAsAuth(admin, second.userId);
    } finally {
      await admin.end({ timeout: 5 });
    }
    const delayed = await api.call(first, 'POST', '/v1/push-tokens', { body });
    expect([bound.status, delayed.status]).toStrictEqual([204, 403]);
    await expect(tokenRows(first, second)).resolves.toStrictEqual([]);
  });

  it('keeps the registration order and private lock helpers inaccessible to a signed-in caller', async () => {
    const me = await user('app-push-fence-rls');
    const results = await Promise.all([
      outcomeOf(asUser(me, async ({ tx }) => tx`select * from nett.apns_registration_fences`)),
      outcomeOf(asUser(me, async ({ tx }) => tx`select nett.apns_lock_owner(${me.userId})`)),
      outcomeOf(asUser(me, async ({ tx }) => tx`select nett.apns_lock_sign_in(${me.userId}, null)`)),
    ]);
    expect(results).toStrictEqual(['42501', '42501', '42501']);
  });

  it('removes only the caller’s own token, idempotently; a malformed token is invalid', async () => {
    const api = await appApi();
    const me = await user('app-push-del');
    const other = await user('app-push-del-other');
    const [mine, theirs] = [apnsToken(), apnsToken()];
    await api.call(other, 'POST', '/v1/push-tokens', { body: { token: theirs, environment: 'production' } });
    await api.call(me, 'POST', '/v1/push-tokens', { body: { token: mine, environment: 'production' } });
    const replies = await Promise.all([
      api.call(me, 'DELETE', `/v1/push-tokens/${mine.toUpperCase()}`),
      api.call(me, 'DELETE', `/v1/push-tokens/${mine}`),
      api.call(me, 'DELETE', `/v1/push-tokens/${theirs}`),
      api.call(me, 'DELETE', '/v1/push-tokens/not-hex'),
    ]);
    expect(replies.map((r) => `${r.status} ${errorCode(r)}`)).toStrictEqual([
      '204 ',
      '204 ',
      '204 ',
      '400 invalid_input',
    ]);
    await expect(tokenRows(me, other)).resolves.toStrictEqual([
      { owner_id: other.userId, token: theirs, environment: 'production', device_id: null },
    ]);
  });

  it('refuses devices, push tokens and agent tokens in the demo workspace (403), as the web does', async () => {
    const api = await appApi();
    const demo = await user('app-demo');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
    const replies = await Promise.all([
      api.call(demo, 'POST', '/v1/devices', { body: { name: 'iPhone 14 Pro' } }),
      api.call(demo, 'POST', '/v1/push-tokens', { body: { token: apnsToken(), environment: 'production' } }),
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
                     values (${other.userId}, ${apnsToken()}, 'production')`;
      }),
    );
    // Row level security: the row's owner must be the caller.
    expect(outcome).toBe('42501');
    await expect(tokenRows(other)).resolves.toStrictEqual([]);
  });
});
