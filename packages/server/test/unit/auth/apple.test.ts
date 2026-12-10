/**
 * The Sign in with Apple client (auth/apple.ts, docs/sign-in-providers.md §4): the client secret it
 * mints, what it sends to Apple's /auth/token and /auth/revoke, and how it reads the answers. A
 * scripted fetch stands in for Apple; every key and token is made for the test. Request shapes follow
 * developer.apple.com/documentation/signinwithapplerestapi (generate-and-validate-tokens,
 * revoke-tokens, errorresponse) and accountorganizationaldatasharing/creating-a-client-secret, read
 * 10 Dec 2026.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { base64UrlDecode, base64UrlEncode } from '../../../src/auth/base64url.ts';
import {
  APPLE_APP_CLIENT_ID,
  APPLE_REQUEST_SECRET_SECONDS,
  APPLE_SECRET_MAX_SECONDS,
  APPLE_WEB_CLIENT_ID,
  AppleError,
  appleClientSecret,
  appleSignInPort,
} from '../../../src/auth/apple.ts';
import type { AppleSignInKey } from '../../../src/auth/apple.ts';

const NOW = new Date('2026-12-10T06:00:00.000Z');
const IAT = Math.floor(NOW.getTime() / 1000);
const KEY_ID = 'ABC123DEFG';
const TEAM_ID = 'TEAM123456';
const APPLE_USER = '001234.0a1b2c3d4e5f60718293a4b5c6d7e8f9.0612';
const REFRESH = 'r0a1b2c3d4e5f60718293a4b5c6d7e8f9.0.srzq.SyntheticRefreshToken-abc_123';

interface TestKey {
  key: AppleSignInKey;
  publicKey: CryptoKey;
}

function pem(der: Uint8Array): string {
  let text = '';
  for (const byte of der) text += String.fromCodePoint(byte);
  const lines = btoa(text).match(/.{1,64}/gu) ?? [];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----\n`;
}

async function testKey(): Promise<TestKey> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  return { key: { keyId: KEY_ID, teamId: TEAM_ID, privateKeyPem: pem(der) }, publicKey: pair.publicKey };
}

function jsonPart(part: string): Record<string, unknown> {
  const value: unknown = JSON.parse(new TextDecoder().decode(base64UrlDecode(part)));
  if (typeof value !== 'object' || value === null) throw new Error('not an object');
  return Object.fromEntries(Object.entries(value));
}

interface Jwt {
  header: Record<string, unknown>;
  claims: Record<string, unknown>;
  verifies: boolean;
}

async function readJwt(token: string, publicKey: CryptoKey): Promise<Jwt> {
  const [header = '', claims = '', signature = ''] = token.split('.');
  const verifies = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    publicKey,
    base64UrlDecode(signature),
    new TextEncoder().encode(`${header}.${claims}`),
  );
  return { header: jsonPart(header), claims: jsonPart(claims), verifies };
}

function encodedPart(value: unknown): string {
  return base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
}

/** An unsigned ID token with these claims (Apple's comes over TLS straight from Apple). */
function idToken(claims: Record<string, unknown>): string {
  return `${encodedPart({ alg: 'RS256', kid: 'apple-key' })}.${encodedPart(claims)}.c2lnbmF0dXJl`;
}

/** A token answer whose ID token is for the web's Services ID. */
function webTokenAnswer(): Response {
  return tokenAnswer({
    id_token: idToken({ iss: 'https://appleid.apple.com', aud: APPLE_WEB_CLIENT_ID, sub: APPLE_USER }),
  });
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

/** The request sent first, or a failure: the test needs one to go on. */
function firstSent(sent: readonly Sent[]): Sent {
  const [first] = sent;
  if (first === undefined) throw new Error('nothing was sent');
  return first;
}

/** Calls `call` `times` times, one after another (the answers are scripted in order). */
async function inTurn(times: number, call: () => Promise<string>): Promise<string[]> {
  const results: string[] = [];
  for (let i = 0; i < times; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one call at a time, in the scripted order
    results.push(await call());
  }
  return results;
}

function tokenAnswer(over: Record<string, unknown> = {}): Response {
  return Response.json({
    access_token: 'a0b1c2.synthetic-access',
    token_type: 'Bearer',
    expires_in: 3600,
    refresh_token: REFRESH,
    id_token: idToken({ iss: 'https://appleid.apple.com', aud: APPLE_APP_CLIENT_ID, sub: APPLE_USER }),
    ...over,
  });
}

interface Sent {
  url: string;
  method: string;
  contentType: string | null;
  form: Record<string, string>;
}

/** A fetch that answers each call from `answers` in turn and records what was sent. */
function scripted(answers: (() => Response | Promise<Response>)[]): { fetch: typeof fetch; sent: Sent[] } {
  const sent: Sent[] = [];
  const queue = [...answers];
  const scriptedFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const body = init?.body;
    const form = body instanceof URLSearchParams ? Object.fromEntries(body) : {};
    sent.push({
      url: urlOf(input),
      method: init?.method ?? 'GET',
      contentType: new Headers(init?.headers).get('content-type'),
      form,
    });
    const next = queue.shift();
    if (next === undefined) throw new Error('no answer scripted');
    return next();
  });
  return { fetch: scriptedFetch, sent };
}

/** A fetch that never answers until its signal aborts. */
function hanging(): Mock<typeof globalThis.fetch> {
  return vi.fn<typeof globalThis.fetch>(
    async (_input, init) =>
      // oxlint-disable-next-line promise/avoid-new -- a request that waits for its signal
      new Promise<Response>((_resolve, reject) => {
        const stop = (): void => {
          reject(new DOMException('aborted', 'AbortError'));
        };
        if (init?.signal?.aborted === true) stop();
        init?.signal?.addEventListener('abort', stop);
      }),
  );
}

/** A 200 whose body starts and never finishes: headers arrive, then nothing until the signal aborts. */
function stalledBody(): Mock<typeof globalThis.fetch> {
  return vi.fn<typeof globalThis.fetch>(async (_input, init) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"access_token":'));
        init?.signal?.addEventListener('abort', () => {
          controller.error(new DOMException('aborted', 'AbortError'));
        });
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
  });
}

/** What a call ended in: 'ok:<value>', the AppleError's code, or another error's name. */
async function ended(pending: Promise<unknown>): Promise<string> {
  try {
    return `ok:${String(await pending)}`;
  } catch (error) {
    if (error instanceof AppleError) return error.code;
    return error instanceof Error ? error.name : 'unknown';
  }
}

function appleError(error: string, status = 400): () => Response {
  return () => Response.json({ error }, { status });
}

describe('appleClientSecret', () => {
  it('signs an ES256 JWT for the client id, from the team, for Apple, with the key id', async () => {
    const { key, publicKey } = await testKey();
    const secret = await appleClientSecret(key, {
      clientId: APPLE_WEB_CLIENT_ID,
      now: NOW,
      lifetimeSeconds: 600,
    });
    await expect(readJwt(secret, publicKey)).resolves.toStrictEqual({
      header: { alg: 'ES256', kid: KEY_ID },
      claims: {
        iss: TEAM_ID,
        iat: IAT,
        exp: IAT + 600,
        aud: 'https://appleid.apple.com',
        sub: APPLE_WEB_CLIENT_ID,
      },
      verifies: true,
    });
  });

  it('allows up to Apple’s six months and no longer, in whole seconds', async () => {
    const { key } = await testKey();
    const mint = async (lifetimeSeconds: number): Promise<string> =>
      ended(appleClientSecret(key, { clientId: APPLE_APP_CLIENT_ID, now: NOW, lifetimeSeconds }));
    const results = await Promise.all(
      [APPLE_SECRET_MAX_SECONDS, APPLE_SECRET_MAX_SECONDS + 1, 0, -5, 1.5].map(async (life) => mint(life)),
    );
    expect(results.map((r) => r.startsWith('ok:'))).toStrictEqual([true, false, false, false, false]);
  });

  it('refuses a key id or team id that is not 10 letters and digits, and a client id that is not one', async () => {
    const { key } = await testKey();
    const bad: [AppleSignInKey, string][] = [
      [{ ...key, keyId: 'abc123defg' }, APPLE_APP_CLIENT_ID],
      [{ ...key, keyId: 'ABC123' }, APPLE_APP_CLIENT_ID],
      [{ ...key, teamId: 'TEAM 12345' }, APPLE_APP_CLIENT_ID],
      [key, 'com nettsavings'],
      [key, ''],
    ];
    const results = await Promise.all(
      bad.map(async ([k, clientId]) =>
        ended(appleClientSecret(k, { clientId, now: NOW, lifetimeSeconds: 60 })),
      ),
    );
    expect(results).toStrictEqual(bad.map(() => 'RangeError'));
  });

  it('refuses a key that is not a P-256 PKCS #8 key, without quoting it', async () => {
    const { key } = await testKey();
    const rsa = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign'],
    );
    const rsaPem = pem(new Uint8Array(await crypto.subtle.exportKey('pkcs8', rsa.privateKey)));
    const failures = await Promise.all(
      ['not a key', '-----BEGIN PRIVATE KEY-----\n!!!\n-----END PRIVATE KEY-----', rsaPem].map(
        async (privateKeyPem) =>
          appleClientSecret(
            { ...key, privateKeyPem },
            { clientId: APPLE_APP_CLIENT_ID, now: NOW, lifetimeSeconds: 60 },
          ).catch(String),
      ),
    );
    expect(failures.map((f) => f.startsWith('RangeError: apple: the Sign in with Apple key'))).toStrictEqual([
      true,
      true,
      true,
    ]);
    expect(failures.filter((f) => ['PRIVATE KEY', 'not a key'].some((s) => f.includes(s)))).toStrictEqual([]);
  });
});

describe('exchangeCode', () => {
  it('posts the code to /auth/token as a form, with a five-minute secret for the client id', async () => {
    const { key, publicKey } = await testKey();
    const apple = scripted([() => tokenAnswer()]);
    const port = appleSignInPort({ key, fetch: apple.fetch, now: () => NOW });
    await expect(
      port.exchangeCode({ clientId: APPLE_APP_CLIENT_ID, code: 'c0de.synthetic' }),
    ).resolves.toStrictEqual({
      refreshToken: REFRESH,
      subject: APPLE_USER,
    });
    const request = firstSent(apple.sent);
    expect(request).toMatchObject({
      url: 'https://appleid.apple.com/auth/token',
      method: 'POST',
      contentType: 'application/x-www-form-urlencoded',
      form: { client_id: APPLE_APP_CLIENT_ID, code: 'c0de.synthetic', grant_type: 'authorization_code' },
    });
    expect(Object.keys(request.form).toSorted()).toStrictEqual([
      'client_id',
      'client_secret',
      'code',
      'grant_type',
    ]);
    const secret = await readJwt(String(request.form.client_secret), publicKey);
    expect(secret.claims).toMatchObject({
      sub: APPLE_APP_CLIENT_ID,
      exp: IAT + APPLE_REQUEST_SECRET_SECONDS,
    });
  });

  it('sends the redirect URI only when the authorization request had one (the web)', async () => {
    const { key } = await testKey();
    const apple = scripted([webTokenAnswer]);
    const port = appleSignInPort({ key, fetch: apple.fetch, now: () => NOW });
    await port.exchangeCode({
      clientId: APPLE_WEB_CLIENT_ID,
      code: 'c0de',
      redirectUri: 'https://app.nettsavings.com/auth/callback',
    });
    expect(firstSent(apple.sent).form.redirect_uri).toBe('https://app.nettsavings.com/auth/callback');
  });

  it('reads Apple’s refusal of the code as rejected, naming Apple’s error and nothing else', async () => {
    const { key } = await testKey();
    const port = appleSignInPort({
      key,
      fetch: scripted([
        appleError('invalid_grant'),
        appleError('invalid_client', 401),
        appleError('something_new'),
      ]).fetch,
      now: () => NOW,
    });
    const exchange = async (): Promise<string> =>
      ended(port.exchangeCode({ clientId: APPLE_APP_CLIENT_ID, code: 'c' }));
    await expect(exchange()).resolves.toBe('apple_invalid_grant');
    await expect(exchange()).resolves.toBe('apple_invalid_client');
    await expect(exchange()).resolves.toBe('http_400');
  });

  it('refuses an answer that is not Apple’s token for this client: no refresh token, another audience or issuer', async () => {
    const { key } = await testKey();
    const answers = [
      () => tokenAnswer({ refresh_token: undefined }),
      () => tokenAnswer({ refresh_token: 'has space' }),
      () =>
        tokenAnswer({
          id_token: idToken({ iss: 'https://appleid.apple.com', aud: APPLE_WEB_CLIENT_ID, sub: APPLE_USER }),
        }),
      () =>
        tokenAnswer({
          id_token: idToken({ iss: 'https://example.com', aud: APPLE_APP_CLIENT_ID, sub: APPLE_USER }),
        }),
      () =>
        tokenAnswer({ id_token: idToken({ iss: 'https://appleid.apple.com', aud: APPLE_APP_CLIENT_ID }) }),
      () => tokenAnswer({ id_token: 'not.a-jwt' }),
      () => new Response('not json', { status: 200 }),
    ];
    const port = appleSignInPort({ key, fetch: scripted(answers).fetch, now: () => NOW });
    const results = await inTurn(answers.length, async () =>
      ended(port.exchangeCode({ clientId: APPLE_APP_CLIENT_ID, code: 'c' })),
    );
    expect(results).toStrictEqual(answers.map(() => 'invalid_response'));
  });

  it('accepts an ID token whose audience is a list holding the client id', async () => {
    const { key } = await testKey();
    const listed = idToken({ iss: 'https://appleid.apple.com', aud: [APPLE_APP_CLIENT_ID], sub: APPLE_USER });
    const port = appleSignInPort({
      key,
      fetch: scripted([() => tokenAnswer({ id_token: listed })]).fetch,
      now: () => NOW,
    });
    await expect(port.exchangeCode({ clientId: APPLE_APP_CLIENT_ID, code: 'c' })).resolves.toMatchObject({
      subject: APPLE_USER,
    });
  });

  it('gives up at its own deadline while Apple’s answer is still arriving, with no signal of the caller’s', async () => {
    const { key } = await testKey();
    const port = appleSignInPort({ key, fetch: stalledBody(), now: () => NOW, timeoutMs: 30 });
    await expect(ended(port.exchangeCode({ clientId: APPLE_APP_CLIENT_ID, code: 'c' }))).resolves.toBe(
      'timeout',
    );
  });

  it('reads the caller’s stop while Apple’s answer is arriving as the caller’s own', async () => {
    const { key } = await testKey();
    const stalled = stalledBody();
    const port = appleSignInPort({ key, fetch: stalled, now: () => NOW, timeoutMs: 2000 });
    const controller = new AbortController();
    const pending = ended(
      port.exchangeCode({ clientId: APPLE_APP_CLIENT_ID, code: 'c' }, { signal: controller.signal }),
    );
    await vi.waitFor(() => {
      expect(stalled.mock.calls.length).toBeGreaterThan(0);
    });
    controller.abort();
    await expect(pending).resolves.toBe('aborted');
  });

  it('refuses a client id Nett does not have and an empty code, sending nothing', async () => {
    const { key } = await testKey();
    const apple = scripted([]);
    const port = appleSignInPort({ key, fetch: apple.fetch, now: () => NOW });
    const results = await Promise.all([
      ended(port.exchangeCode({ clientId: 'com.example.other', code: 'c' })),
      ended(port.exchangeCode({ clientId: APPLE_APP_CLIENT_ID, code: '' })),
      ended(port.exchangeCode({ clientId: APPLE_APP_CLIENT_ID, code: 'line\nbreak' })),
    ]);
    expect({ results, sent: apple.sent.length }).toStrictEqual({
      results: ['RangeError', 'RangeError', 'RangeError'],
      sent: 0,
    });
  });
});

describe('revokeRefreshToken', () => {
  it('posts the token to /auth/revoke as a refresh token, with a secret for its client id', async () => {
    const { key, publicKey } = await testKey();
    const apple = scripted([() => new Response(null, { status: 200 })]);
    const port = appleSignInPort({ key, fetch: apple.fetch, now: () => NOW });
    await expect(
      port.revokeRefreshToken({ clientId: APPLE_WEB_CLIENT_ID, refreshToken: REFRESH }),
    ).resolves.toBeUndefined();
    const request = firstSent(apple.sent);
    expect(request).toMatchObject({
      url: 'https://appleid.apple.com/auth/revoke',
      method: 'POST',
      contentType: 'application/x-www-form-urlencoded',
      form: { client_id: APPLE_WEB_CLIENT_ID, token: REFRESH, token_type_hint: 'refresh_token' },
    });
    const secret = await readJwt(String(request.form.client_secret), publicKey);
    expect(secret.claims).toMatchObject({ sub: APPLE_WEB_CLIENT_ID, aud: 'https://appleid.apple.com' });
  });

  it('reads invalid_grant as Apple refusing, never as done: a mismatched client id or an invalid token', async () => {
    const { key } = await testKey();
    const port = appleSignInPort({
      key,
      fetch: scripted([appleError('invalid_grant')]).fetch,
      now: () => NOW,
    });
    await expect(
      ended(port.revokeRefreshToken({ clientId: APPLE_APP_CLIENT_ID, refreshToken: REFRESH })),
    ).resolves.toBe('apple_invalid_grant');
  });

  it('throws every other answer, for the job to retry', async () => {
    const { key } = await testKey();
    const answers = [
      appleError('invalid_client'),
      appleError('invalid_request'),
      () => new Response('<html>busy</html>', { status: 503 }),
      () => new Response('', { status: 429 }),
      () => new Response('not json', { status: 400 }),
      () => {
        throw new TypeError('network down');
      },
    ];
    const port = appleSignInPort({ key, fetch: scripted(answers).fetch, now: () => NOW });
    const results = await inTurn(answers.length, async () =>
      ended(port.revokeRefreshToken({ clientId: APPLE_APP_CLIENT_ID, refreshToken: REFRESH })),
    );
    expect(results).toStrictEqual([
      'apple_invalid_client',
      'apple_invalid_request',
      'http_503',
      'http_429',
      'http_400',
      'unreachable',
    ]);
  });

  it('gives up at its own deadline, and tells the caller’s own stop apart', async () => {
    const { key } = await testKey();
    const timed = appleSignInPort({ key, fetch: hanging(), now: () => NOW, timeoutMs: 20 });
    await expect(
      ended(timed.revokeRefreshToken({ clientId: APPLE_APP_CLIENT_ID, refreshToken: REFRESH })),
    ).resolves.toBe('timeout');
    const stopped = appleSignInPort({ key, fetch: hanging(), now: () => NOW, timeoutMs: 2000 });
    const controller = new AbortController();
    const pending = ended(
      stopped.revokeRefreshToken(
        { clientId: APPLE_APP_CLIENT_ID, refreshToken: REFRESH },
        { signal: controller.signal },
      ),
    );
    controller.abort();
    await expect(pending).resolves.toBe('aborted');
  });

  it('reads a stop that comes while Apple is answering as the caller’s own', async () => {
    const { key } = await testKey();
    const waiting = hanging();
    const port = appleSignInPort({
      key,
      fetch: waiting,
      now: () => NOW,
      timeoutMs: 2000,
    });
    const controller = new AbortController();
    const pending = ended(
      port.revokeRefreshToken(
        { clientId: APPLE_APP_CLIENT_ID, refreshToken: REFRESH },
        { signal: controller.signal },
      ),
    );
    await vi.waitFor(() => {
      expect(waiting.mock.calls.length).toBeGreaterThan(0);
    });
    controller.abort();
    await expect(pending).resolves.toBe('aborted');
  });

  it('names a Sign in with Apple key it cannot sign with, sending nothing', async () => {
    const { key } = await testKey();
    const apple = scripted([]);
    const broken = [
      { ...key, privateKeyPem: 'not a key' },
      { ...key, keyId: 'short' },
      { ...key, teamId: 'team 12345' },
    ];
    const results = await Promise.all(
      broken.map(async (k) =>
        ended(
          appleSignInPort({ key: k, fetch: apple.fetch, now: () => NOW }).revokeRefreshToken({
            clientId: APPLE_APP_CLIENT_ID,
            refreshToken: REFRESH,
          }),
        ),
      ),
    );
    expect({ results, sent: apple.sent.length }).toStrictEqual({
      results: ['bad_key', 'bad_key', 'bad_key'],
      sent: 0,
    });
  });

  it('refuses a token it could never have kept, sending nothing', async () => {
    const { key } = await testKey();
    const apple = scripted([]);
    const port = appleSignInPort({ key, fetch: apple.fetch, now: () => NOW });
    const results = await Promise.all(
      ['', 'has space', 'x'.repeat(1025)].map(async (refreshToken) =>
        ended(port.revokeRefreshToken({ clientId: APPLE_APP_CLIENT_ID, refreshToken })),
      ),
    );
    expect({ results, sent: apple.sent.length }).toStrictEqual({
      results: ['RangeError', 'RangeError', 'RangeError'],
      sent: 0,
    });
  });

  it('never puts a token, a secret or Apple’s body in its errors', async () => {
    const { key } = await testKey();
    const apple = scripted([
      () => Response.json({ error: 'invalid_client', detail: REFRESH }, { status: 400 }),
    ]);
    const port = appleSignInPort({ key, fetch: apple.fetch, now: () => NOW });
    const error = await port
      .revokeRefreshToken({ clientId: APPLE_APP_CLIENT_ID, refreshToken: REFRESH })
      .catch((error_: unknown) => error_);
    const text = `${String(error)} ${JSON.stringify(error)}`;
    const secret = String(firstSent(apple.sent).form.client_secret);
    const leaked = [REFRESH, secret, 'detail'].filter((s) => text.includes(s));
    expect(leaked).toStrictEqual([]);
  });
});
