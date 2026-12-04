/** The Auth Admin REST calls the demo needs, against a recording fake fetch (no network). */
import { describe, expect, it } from 'vitest';
import { createAuthAdmin, unguessablePassword } from '../../../src/platform/auth-admin.ts';

const CONFIG = { url: 'https://project.example.test/', secretKey: 'sb_secret_synthetic_key' };
const USER = '7f3c1e52-0c1a-4a57-9a35-6f1f0e7b2c11';

interface Call {
  method: string;
  url: string;
  body: unknown;
  auth: string | null;
}

/** A field of a recorded JSON body. */
function bodyField(call: Call | undefined, key: string): unknown {
  const body = call?.body;
  return typeof body === 'object' && body !== null ? Reflect.get(body, key) : undefined;
}

/** The keys of a recorded JSON body. */
function bodyKeys(call: Call | undefined): string[] {
  const body = call?.body;
  return typeof body === 'object' && body !== null ? Object.keys(body).toSorted() : [];
}

/** Answers by "METHOD path" (path relative to /auth/v1/admin); unknown routes get 500. */
function fakeFetch(routes: Record<string, [number, unknown]>) {
  const calls: Call[] = [];
  /** Each call's abort signal, in order (null when none was given). */
  const signals: (AbortSignal | null)[] = [];
  const impl = async (input: string, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? 'GET';
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    const headers = new Headers(init?.headers);
    calls.push({ method, url: input, body, auth: headers.get('authorization') });
    signals.push(init?.signal ?? null);
    const path = input.replace('https://project.example.test/auth/v1/admin', '');
    const [status, json] = routes[`${method} ${path}`] ?? [500, { msg: 'unexpected' }];
    return new Response(json === null ? null : JSON.stringify(json), { status });
  };
  return { calls, signals, impl };
}

describe('mintSignIn', () => {
  it('asks for a magic link and returns the user, token hash and verification type', async () => {
    const fake = fakeFetch({
      'POST /generate_link': [
        200,
        { id: USER, email: 'demo@example.test', hashed_token: 'hash-1', verification_type: 'magiclink' },
      ],
    });
    const minted = await createAuthAdmin(CONFIG, fake.impl).mintSignIn('demo@example.test');
    expect(minted).toStrictEqual({ userId: USER, tokenHash: 'hash-1', verificationType: 'magiclink' });
    expect(fake.calls).toStrictEqual([
      {
        method: 'POST',
        url: 'https://project.example.test/auth/v1/admin/generate_link',
        body: { type: 'magiclink', email: 'demo@example.test' },
        auth: 'Bearer sb_secret_synthetic_key',
      },
    ]);
  });

  it('fails on an error status or an unexpected body, never returning a partial result', async () => {
    const failing = fakeFetch({ 'POST /generate_link': [422, { msg: 'nope' }] });
    const odd = fakeFetch({ 'POST /generate_link': [200, { id: USER }] });
    await expect(createAuthAdmin(CONFIG, failing.impl).mintSignIn('a@example.test')).rejects.toThrow('422');
    await expect(createAuthAdmin(CONFIG, odd.impl).mintSignIn('a@example.test')).rejects.toThrow(
      'unexpected response',
    );
  });
});

describe('resetUser', () => {
  it('re-asserts the account and removes every MFA factor and passkey', async () => {
    const fake = fakeFetch({
      [`PUT /users/${USER}`]: [200, { id: USER }],
      [`GET /users/${USER}/factors`]: [200, [{ id: 'f-1' }, { id: 'f-2' }]],
      [`DELETE /users/${USER}/factors/f-1`]: [200, {}],
      [`DELETE /users/${USER}/factors/f-2`]: [200, {}],
      [`GET /users/${USER}/passkeys`]: [200, [{ id: 'p-1' }]],
      [`DELETE /users/${USER}/passkeys/p-1`]: [204, null],
    });
    await createAuthAdmin(CONFIG, fake.impl).resetUser(USER, 'demo@example.test');
    const [update, ...rest] = fake.calls;
    expect(update?.method).toBe('PUT');
    expect(update?.body).toMatchObject({
      email: 'demo@example.test',
      email_confirm: true,
      ban_duration: 'none',
      user_metadata: { demo: true },
    });
    expect(bodyField(update, 'password')).toMatch(/^Aa1-[0-9A-Za-z]{43}$/u);
    expect(rest.map((c) => `${c.method} ${c.url.split('/admin')[1]}`).toSorted()).toStrictEqual([
      `DELETE /users/${USER}/factors/f-1`,
      `DELETE /users/${USER}/factors/f-2`,
      `DELETE /users/${USER}/passkeys/p-1`,
      `GET /users/${USER}/factors`,
      `GET /users/${USER}/passkeys`,
    ]);
  });

  it('leaves the email alone when none is configured and copes with passkeys being off', async () => {
    const fake = fakeFetch({
      [`PUT /users/${USER}`]: [200, { id: USER }],
      [`GET /users/${USER}/factors`]: [200, []],
      [`GET /users/${USER}/passkeys`]: [404, { msg: 'not found' }],
    });
    await createAuthAdmin(CONFIG, fake.impl).resetUser(USER, null);
    expect(bodyKeys(fake.calls[0])).toStrictEqual(['ban_duration', 'password', 'user_metadata']);
  });

  it('fails loudly when the account cannot be updated, and refuses a malformed id', async () => {
    const fake = fakeFetch({ [`PUT /users/${USER}`]: [500, { msg: 'down' }] });
    await expect(createAuthAdmin(CONFIG, fake.impl).resetUser(USER, null)).rejects.toThrow('update user');
    await expect(createAuthAdmin(CONFIG, fake.impl).resetUser('../users', null)).rejects.toThrow(RangeError);
    expect(fake.calls.map((c) => c.method)).toStrictEqual(['PUT']);
  });
});

describe('deleteUser', () => {
  it('hard-deletes the user with the secret key', async () => {
    const fake = fakeFetch({ [`DELETE /users/${USER}`]: [200, {}] });
    await expect(createAuthAdmin(CONFIG, fake.impl).deleteUser(USER)).resolves.toBeUndefined();
    expect(
      fake.calls.map((c) => [c.method, c.url.split('/admin')[1], bodyField(c, 'should_soft_delete'), c.auth]),
    ).toStrictEqual([['DELETE', `/users/${USER}`, false, 'Bearer sb_secret_synthetic_key']]);
  });

  it('takes Auth’s own “no such user” as done: a deletion that raced it (another tab) already went through', async () => {
    const fake = fakeFetch({
      [`DELETE /users/${USER}`]: [404, { code: 404, error_code: 'user_not_found', msg: 'User not found' }],
    });
    await expect(createAuthAdmin(CONFIG, fake.impl).deleteUser(USER)).resolves.toBeUndefined();
  });

  it('hands Auth’s call the caller’s signal, so a step deadline cancels it', async () => {
    const fake = fakeFetch({ [`DELETE /users/${USER}`]: [200, {}] });
    const step = new AbortController();
    await createAuthAdmin(CONFIG, fake.impl).deleteUser(USER, { signal: step.signal });
    expect(fake.signals).toStrictEqual([step.signal]);
  });

  it('never takes another 404 (a wrong URL, a proxy) as gone', async () => {
    const wrongRoute = fakeFetch({ [`DELETE /users/${USER}`]: [404, { message: 'no Route matched' }] });
    const noBody = fakeFetch({ [`DELETE /users/${USER}`]: [404, null] });
    await expect(createAuthAdmin(CONFIG, wrongRoute.impl).deleteUser(USER)).rejects.toThrow('404');
    await expect(createAuthAdmin(CONFIG, noBody.impl).deleteUser(USER)).rejects.toThrow('404');
  });

  it('fails loudly on any other status, and refuses a malformed id before calling', async () => {
    const fake = fakeFetch({ [`DELETE /users/${USER}`]: [500, { msg: 'down' }] });
    await expect(createAuthAdmin(CONFIG, fake.impl).deleteUser(USER)).rejects.toThrow('delete user');
    await expect(createAuthAdmin(CONFIG, fake.impl).deleteUser('../users')).rejects.toThrow(RangeError);
    expect(fake.calls.map((c) => c.method)).toStrictEqual(['DELETE']);
  });
});

describe('unguessablePassword', () => {
  it('is long, varied and different every time', () => {
    const passwords = Array.from({ length: 50 }, () => unguessablePassword());
    expect(new Set(passwords).size).toBe(50);
    for (const p of passwords) expect(p).toMatch(/^Aa1-[0-9A-Za-z]{43}$/u);
  });
});
