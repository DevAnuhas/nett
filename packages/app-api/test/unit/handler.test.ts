/**
 * The handler's checks that come before any database work (docs/ios/ARCHITECTURE.md §4.1):
 * routing under both path prefixes, 404 / 405 / OPTIONS, a declared oversized body, and every
 * refused bearer. The pool points at a closed port: a test that reached the database (the session
 * check, D-090, is the first query) would get a 503, not the status it expects.
 */
import { describe, expect, it } from 'vitest';
import { createDb } from '@nett/server/db.ts';
import { AUTH_MESSAGES, KeySetUnavailableError } from '../../src/auth.ts';
import { UNAVAILABLE_MESSAGE } from '../../src/errors.ts';
import { createAppApiHandler } from '../../src/handler.ts';
import { jwtKit } from './jwt-kit.ts';

const USER = '0b9f2c1e-4d5a-4f6b-8c7d-9e0f1a2b3c4d';
const ID = '5f0c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b';

async function setup() {
  const kit = await jwtKit();
  const handler = createAppApiHandler({
    sql: createDb('postgresql://nobody:nothing@127.0.0.1:1/none', { max: 1 }),
    auth: kit.auth,
  });
  return { kit, handler };
}

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${path}`, init);
}

async function errorOf(res: Response): Promise<{ code: string; message: string }> {
  const body: unknown = await res.json();
  const error: unknown = typeof body === 'object' && body !== null ? Reflect.get(body, 'error') : null;
  return {
    code: String(typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : ''),
    message: String(typeof error === 'object' && error !== null ? Reflect.get(error, 'message') : ''),
  };
}

describe('the handler before the database', () => {
  it.each(['/app/v1/home', '/v1/home', '/functions/v1/app/v1/home'])(
    'routes %s (unauthenticated: 401, so the route matched)',
    async (path) => {
      const { handler } = await setup();
      const res = await handler(request(path));
      expect(res.status).toBe(401);
      expect(res.headers.get('www-authenticate')).toBe('Bearer');
      await expect(errorOf(res)).resolves.toStrictEqual({
        code: 'unauthorized',
        message: AUTH_MESSAGES.missing,
      });
    },
  );

  it.each(['/app/v1/nothing', '/app/v2/home', '/app', '/', '/app/v1/transactions/not-a-uuid'])(
    'answers 404 for %s without asking for a token',
    async (path) => {
      const { handler } = await setup();
      const res = await handler(request(path));
      expect(res.status).toBe(404);
      await expect(errorOf(res)).resolves.toMatchObject({ code: 'not_found' });
    },
  );

  it('answers 405 with Allow for a method the path does not take, OPTIONS included (no CORS)', async () => {
    const { handler } = await setup();
    const put = await handler(request('/app/v1/me', { method: 'PUT' }));
    expect(put.status).toBe(405);
    expect(put.headers.get('allow')).toBe('GET, PATCH');
    await expect(errorOf(put)).resolves.toMatchObject({ code: 'method_not_allowed' });
    const options = await handler(request('/app/v1/home', { method: 'OPTIONS' }));
    expect(options.status).toBe(405);
    expect(options.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('refuses a declared body over 64 KB before authenticating', async () => {
    const { handler } = await setup();
    const res = await handler(
      request('/app/v1/transactions', {
        method: 'POST',
        headers: { 'content-length': String(64 * 1024 + 1), 'content-type': 'application/json' },
      }),
    );
    expect(res.status).toBe(413);
    await expect(errorOf(res)).resolves.toMatchObject({ code: 'payload_too_large' });
  });

  it('refuses a declared file body over 7.5 MB, and lets one under it through to auth', async () => {
    const { handler } = await setup();
    const big = await handler(
      request('/app/v1/imports', { method: 'POST', headers: { 'content-length': '7500001' } }),
    );
    expect(big.status).toBe(413);
    const fine = await handler(
      request('/app/v1/imports', { method: 'POST', headers: { 'content-length': '7000000' } }),
    );
    expect(fine.status).toBe(401);
  });

  it.each([
    ['an MCP client token', { client_id: 'some-client' }, AUTH_MESSAGES.notApp],
    ['an anonymous session', { is_anonymous: true }, AUTH_MESSAGES.notApp],
    ['the service role', { role: 'service_role' }, AUTH_MESSAGES.notApp],
  ])('refuses %s with 401', async (_label, claims, message) => {
    const { kit, handler } = await setup();
    const token = await kit.token(USER, claims);
    const res = await handler(
      request(`/app/v1/accounts/${ID}`, { headers: { authorization: `Bearer ${token}` } }),
    );
    expect(res.status).toBe(401);
    await expect(errorOf(res)).resolves.toStrictEqual({ code: 'unauthorized', message });
  });

  it('refuses an expired token with 401', async () => {
    const { kit, handler } = await setup();
    const token = await kit.token(USER, {}, { expiresIn: Math.floor(Date.now() / 1000) - 30 });
    const res = await handler(request('/app/v1/me', { headers: { authorization: `Bearer ${token}` } }));
    expect(res.status).toBe(401);
  });

  it('answers 503 with Retry-After and logs it when the key set is unreachable', async () => {
    const kit = await jwtKit();
    const errors: unknown[] = [];
    const handler = createAppApiHandler({
      sql: createDb('postgresql://nobody:nothing@127.0.0.1:1/none', { max: 1 }),
      auth: {
        ...kit.auth,
        jwks: async () => {
          throw new TypeError('fetch failed');
        },
      },
      onError: (error) => {
        errors.push(error);
      },
    });
    const res = await handler(
      request('/app/v1/me', { headers: { authorization: `Bearer ${await kit.token(USER)}` } }),
    );
    expect({
      status: res.status,
      retryAfter: res.headers.get('retry-after'),
      challenge: res.headers.get('www-authenticate'),
      logged: errors,
    }).toStrictEqual({
      status: 503,
      retryAfter: '5',
      challenge: null,
      logged: [expect.any(KeySetUnavailableError)],
    });
    await expect(errorOf(res)).resolves.toStrictEqual({
      code: 'unavailable',
      message: 'Nett could not check your sign-in just now. Try again in a few seconds.',
    });
  });

  it('refuses a token that names no session with 401, before the database', async () => {
    const { kit, handler } = await setup();
    const token = await kit.token(USER, { session_id: undefined });
    const res = await handler(request('/app/v1/me', { headers: { authorization: `Bearer ${token}` } }));
    expect([res.status, res.headers.get('www-authenticate')]).toStrictEqual([401, 'Bearer']);
    await expect(errorOf(res)).resolves.toStrictEqual({
      code: 'unauthorized',
      message: AUTH_MESSAGES.invalid,
    });
  });

  it('refuses a token whose session id is not a UUID with 401, before the database', async () => {
    const { kit, handler } = await setup();
    const token = await kit.token(USER, { session_id: 'not-a-session' });
    const res = await handler(request('/app/v1/me', { headers: { authorization: `Bearer ${token}` } }));
    expect(res.status).toBe(401);
    await expect(errorOf(res)).resolves.toStrictEqual({
      code: 'unauthorized',
      message: AUTH_MESSAGES.invalid,
    });
  });

  it('answers 503 with Retry-After, never a 401 or a stack trace, when the database cannot confirm the session, and reports it', async () => {
    const { kit } = await setup();
    const errors: unknown[] = [];
    const handler = createAppApiHandler({
      sql: createDb('postgresql://nobody:nothing@127.0.0.1:1/none', { max: 1 }),
      auth: kit.auth,
      onError: (error) => {
        errors.push(error);
      },
    });
    const res = await handler(
      request('/app/v1/me', { headers: { authorization: `Bearer ${await kit.token(USER)}` } }),
    );
    const text = await res.text();
    expect({
      status: res.status,
      retryAfter: res.headers.get('retry-after'),
      challenge: res.headers.get('www-authenticate'),
      reported: errors.length,
      leaks: ['127.0.0.1', 'ECONNREFUSED'].filter((leak) => text.includes(leak)),
      body: JSON.parse(text) as unknown,
    }).toStrictEqual({
      status: 503,
      retryAfter: '5',
      challenge: null,
      reported: 1,
      leaks: [],
      body: { error: { code: 'unavailable', message: UNAVAILABLE_MESSAGE } },
    });
  });

  it('checks the session before the feature switch: a switched-off route is 503, not 409, while the session is unconfirmed', async () => {
    const { kit, handler } = await setup();
    const res = await handler(
      request(`/app/v1/transactions/${ID}/refile`, {
        method: 'POST',
        headers: { authorization: `Bearer ${await kit.token(USER)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ categoryId: ID }),
      }),
    );
    expect(res.status).toBe(503);
  });
});
