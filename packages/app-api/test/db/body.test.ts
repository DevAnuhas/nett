/**
 * Request bodies, headers and paths as the app sends them (docs/ios/ARCHITECTURE.md §4.1): JSON
 * only, an object only, real 204s, the path prefixes the runtime may pass, upper-case ids, the
 * client header, and no CORS.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestUser, deleteTestUsers } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApi, errorCode, readReply, text } from './kit.ts';
import type { Api } from './kit.ts';

describe('request bodies and paths', () => {
  let me: TestUser;
  let api: Api;

  beforeAll(async () => {
    me = await createTestUser('app-body');
    api = await appApi();
  });

  afterAll(async () => {
    await deleteTestUsers(me);
  });

  it.each([
    ['no content type', { raw: '{"digestHour":5}', contentType: null }],
    ['text/plain', { raw: '{"digestHour":5}', contentType: 'text/plain' }],
    ['broken JSON', { raw: '{"digestHour":' }],
    ['a JSON array', { raw: '[{"digestHour":5}]' }],
    ['a JSON string', { raw: '"digestHour"' }],
    ['an empty body', { raw: '' }],
  ])('refuses %s with 400', async (_label, opts) => {
    const reply = await api.call(me, 'PATCH', '/v1/me', opts);
    expect(`${reply.status} ${errorCode(reply)}`).toBe('400 invalid_input');
  });

  it('accepts JSON with a charset parameter', async () => {
    const reply = await api.call(me, 'PATCH', '/v1/me', {
      raw: '{"digestHour":6}',
      contentType: 'application/json; charset=utf-8',
    });
    expect(reply.status).toBe(200);
  });

  it('ignores a body sent to a route that takes none', async () => {
    const reply = await api.call(me, 'POST', `/v1/rules/${crypto.randomUUID()}/undo`, {
      body: { ruleId: 'x' },
    });
    expect(`${reply.status} ${errorCode(reply)}`).toBe('404 not_found');
  });

  it('answers 204 with no body and no content type', async () => {
    const created = await api.call(me, 'POST', '/v1/devices', { body: { name: 'Sample iPhone' } });
    const id = text(created, 'item', 'id');
    const reply = await api.call(me, 'DELETE', `/v1/devices/${id.toUpperCase()}`);
    expect([reply.status, reply.body, reply.headers.get('cache-control')]).toStrictEqual([
      204,
      null,
      'no-store',
    ]);
  });

  it.each(['/app/v1/me', '/v1/me', '/functions/v1/app/v1/me', '/app/v1/me/'])('serves %s', async (path) => {
    const token = await api.jwt.token(me.userId);
    const res = await api.handler(
      new Request(`http://localhost${path}`, { headers: { authorization: `Bearer ${token}` } }),
    );
    const reply = await readReply(res);
    expect([reply.status, reply.headers.get('cache-control')]).toStrictEqual([200, 'no-store']);
  });

  it('sends no CORS headers (native client only)', async () => {
    const reply = await api.call(me, 'GET', '/v1/me', { headers: { origin: 'https://evil.example' } });
    expect(reply.status).toBe(200);
    expect(reply.headers.get('access-control-allow-origin')).toBeNull();
  });
});
