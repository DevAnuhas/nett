/**
 * Parity: when Supabase Auth's key set cannot be read (an outage, a 429, junk, a timeout), an OAuth
 * access token cannot be checked either way: the endpoint answers 503 with Retry-After, never 401
 * invalid_token, so an MCP client retries instead of dropping or re-authorising its connection.
 * Tokens that really are bad still get invalid_token. The key set here is jose's real
 * createRemoteJWKSet with its fetch replaced.
 */
import { SignJWT, base64url, createRemoteJWKSet, customFetch, exportJWK, generateKeyPair } from 'jose';
import type { FetchImplementation, JWK, JWTPayload, RemoteJWKSetOptions } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { upsertOAuthGrant } from '@nett/server/access.ts';
import {
  createTestOAuthClient,
  deleteTestOAuthClients,
  startClientSession,
} from '../../../server/test/db/auth-sessions.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { sampleUseCases } from '../db/fakes.ts';
import type { McpHandler, McpHost } from './host.ts';
import { APP_URL, ISSUER } from './kit.ts';

const JWKS_URL = new URL(`${ISSUER}/.well-known/jwks.json`);

interface Outcome {
  status: number;
  retryAfter: string | null;
  challenge: string | null;
  error: unknown;
  /** A browser client can read Retry-After only when CORS exposes it. */
  exposesRetryAfter: boolean;
  cacheControl: string | null;
}

interface SignOptions {
  expiresIn?: string | number;
  issuer?: string;
  audience?: string;
  alg?: string;
}

async function signed(key: CryptoKey | Uint8Array, claims: JWTPayload, kid: string, opts: SignOptions = {}) {
  return new SignJWT({ role: 'authenticated', ...claims })
    .setProtectedHeader({ alg: opts.alg ?? 'ES256', kid })
    .setIssuer(opts.issuer ?? ISSUER)
    .setAudience(opts.audience ?? 'authenticated')
    .setIssuedAt()
    .setExpirationTime(opts.expiresIn ?? '5m')
    .sign(key);
}

function jsonPart(value: unknown): string {
  return base64url.encode(JSON.stringify(value));
}

/** An unsigned token (`alg: none`) with a placeholder signature, so it still looks like a JWT. */
function unsigned(claims: JWTPayload, kid: string): string {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    role: 'authenticated',
    iss: ISSUER,
    aud: 'authenticated',
    iat: now,
    exp: now + 300,
    ...claims,
  };
  return `${jsonPart({ alg: 'none', kid })}.${jsonPart(payload)}.${base64url.encode('signature')}`;
}

/** A key set that answers with `keys` until `takeDown()`, then answers 503. */
function keySetThatGoesDown(keys: readonly JWK[]) {
  const state = { down: false };
  const fetchKeys: FetchImplementation = async () =>
    state.down ? new Response('down for maintenance', { status: 503 }) : Response.json({ keys });
  return {
    fetchKeys,
    takeDown: () => {
      state.down = true;
    },
  };
}

/** A shared secret an attacker might sign with, hoping HS256 is checked against a public key. */
const SHARED_SECRET = new TextEncoder().encode('a-shared-secret-of-sufficient-length!!');

const OUTAGES: readonly (readonly [string, FetchImplementation])[] = [
  ['answers 503', async () => new Response('down for maintenance', { status: 503 })],
  ['answers 429', async () => new Response('slow down', { status: 429 })],
  ['answers something that is not JSON', async () => new Response('<html>oops</html>', { status: 200 })],
  ['answers a malformed key set', async () => Response.json({ keys: 'nope' })],
  [
    'cannot be reached',
    async () => {
      throw new TypeError('fetch failed');
    },
  ],
  [
    // How fetch reports its abort signal's timeout; jose turns it into JWKSTimeout.
    'times out',
    async () => {
      throw new DOMException('The operation timed out.', 'TimeoutError');
    },
  ],
];

export function describeKeySetParity(host: McpHost): void {
  /** The handler with a remote key set whose every fetch is `fetchKeys`. */
  function handlerWith(fetchKeys: FetchImplementation, options: RemoteJWKSetOptions = {}) {
    return host.handler({
      sql: testSql(),
      resourceUrl: host.resource,
      authorizationServer: ISSUER,
      oauth: {
        issuer: ISSUER,
        audience: 'authenticated',
        jwks: createRemoteJWKSet(JWKS_URL, { ...options, [customFetch]: fetchKeys }),
      },
      useCases: sampleUseCases(),
      appUrl: APP_URL,
    });
  }

  async function outcomeOf(handler: McpHandler, token: string): Promise<Outcome> {
    const res = await handler(
      new Request(host.resource, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2025-06-18',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      }),
    );
    const text = await res.text();
    const error: unknown =
      res.status === 503 || res.status === 401 ? Reflect.get(JSON.parse(text), 'error') : null;
    return {
      status: res.status,
      retryAfter: res.headers.get('retry-after'),
      challenge: res.headers.get('www-authenticate'),
      error,
      exposesRetryAfter: (res.headers.get('access-control-expose-headers') ?? '')
        .split(',')
        .map((name) => name.trim().toLowerCase())
        .includes('retry-after'),
      cacheControl: res.headers.get('cache-control'),
    };
  }

  describe(`the MCP endpoint on ${host.name} when the Auth key set cannot be read`, () => {
    let user: TestUser;
    let privateKey: CryptoKey;
    let otherKey: CryptoKey;
    let jwk: JWK;
    let clientId: string;
    /** The token's live grant session for the client (D-118): every healthy token names it. */
    let sessionId: string;

    beforeAll(async () => {
      user = await createTestUser('mcp-keyset');
      const pair = await generateKeyPair('ES256', { extractable: true });
      const other = await generateKeyPair('ES256');
      ({ privateKey } = pair);
      ({ privateKey: otherKey } = other);
      jwk = { ...(await exportJWK(pair.publicKey)), kid: 'live-key', alg: 'ES256', use: 'sig' };
      clientId = await createTestOAuthClient('Agent');
      sessionId = await startClientSession(user, clientId);
      await asUser(user, async (ctx) =>
        upsertOAuthGrant(ctx, { clientId, clientName: 'Agent', scope: 'read' }),
      );
    });

    afterAll(async () => {
      await deleteTestOAuthClients(clientId);
      await deleteTestUsers(user);
    });

    /** The key set answering with the live key. */
    const healthy: FetchImplementation = async () => Response.json({ keys: [jwk] });

    it.each(OUTAGES)(
      'answers 503 with Retry-After, not invalid_token, when it %s',
      async (_what, fetchKeys) => {
        const token = await signed(
          privateKey,
          { sub: user.userId, client_id: clientId, session_id: sessionId },
          'live-key',
        );
        await expect(outcomeOf(handlerWith(fetchKeys), token)).resolves.toStrictEqual({
          status: 503,
          retryAfter: '5',
          challenge: null,
          error: 'temporarily_unavailable',
          exposesRetryAfter: true,
          cacheControl: 'no-store',
        });
      },
    );

    it('accepts the same token once the key set answers', async () => {
      const token = await signed(
        privateKey,
        { sub: user.userId, client_id: clientId, session_id: sessionId },
        'live-key',
      );
      await expect(outcomeOf(handlerWith(healthy), token)).resolves.toMatchObject({ status: 200 });
    });

    it('still answers invalid_token for a bad signature, an expired token or an unknown key', async () => {
      const claims = { sub: user.userId, client_id: clientId, session_id: sessionId };
      const tokens = await Promise.all([
        signed(otherKey, claims, 'live-key'),
        signed(privateKey, claims, 'live-key', { expiresIn: Math.floor(Date.now() / 1000) - 60 }),
        signed(privateKey, claims, 'retired-key'),
      ]);
      const outcomes = await Promise.all(tokens.map(async (t) => outcomeOf(handlerWith(healthy), t)));
      expect(outcomes.map((o) => [o.status, o.error, o.retryAfter])).toStrictEqual(
        tokens.map(() => [401, 'invalid_token', null]),
      );
    });

    it('answers invalid_token for a wrong issuer, audience or algorithm read against the remote key set', async () => {
      const claims = { sub: user.userId, client_id: clientId, session_id: sessionId };
      const rsa = await generateKeyPair('RS256');
      const tokens = [
        ...(await Promise.all([
          signed(privateKey, claims, 'live-key', { issuer: 'https://evil.test/auth/v1' }),
          signed(privateKey, claims, 'live-key', { audience: 'anon' }),
          signed(SHARED_SECRET, claims, 'live-key', { alg: 'HS256' }),
          // An algorithm the key set has no key for: no key matches, so it can only be refused.
          signed(rsa.privateKey, claims, 'live-key', { alg: 'RS256' }),
        ])),
        unsigned(claims, 'live-key'),
      ];
      const outcomes = await Promise.all(tokens.map(async (t) => outcomeOf(handlerWith(healthy), t)));
      expect(outcomes.map((o) => [o.status, o.error, o.retryAfter])).toStrictEqual(
        tokens.map(() => [401, 'invalid_token', null]),
      );
    });

    // The cached set still decides every token it can: only a token that needs a fresh set (a key id
    // the cache does not hold) waits on Auth, so a bad token is a 503 only while Auth really is down.
    it('keeps checking tokens against the cached key set while Auth is down', async () => {
      const keySet = keySetThatGoesDown([jwk]);
      const handler = handlerWith(
        keySet.fetchKeys,
        // No cooldown, so an unknown key id refetches the set at once rather than after 30 s.
        { cooldownDuration: 0 },
      );
      const claims = { sub: user.userId, client_id: clientId, session_id: sessionId };
      const valid = await signed(privateKey, claims, 'live-key');
      const warm = await outcomeOf(handler, valid);
      expect(warm.status).toBe(200);
      keySet.takeDown();
      const tokens = {
        valid,
        wrongIssuer: await signed(privateKey, claims, 'live-key', { issuer: 'https://evil.test/auth/v1' }),
        expired: await signed(privateKey, claims, 'live-key', {
          expiresIn: Math.floor(Date.now() / 1000) - 60,
        }),
        hs256: await signed(SHARED_SECRET, claims, 'live-key', { alg: 'HS256' }),
        algNone: unsigned(claims, 'live-key'),
        unknownKey: await signed(privateKey, claims, 'rotated-key'),
      };
      const statuses = await Promise.all(
        Object.entries(tokens).map(async ([name, token]) => {
          const outcome = await outcomeOf(handler, token);
          return [name, outcome.status] as const;
        }),
      );
      expect(Object.fromEntries(statuses)).toStrictEqual({
        valid: 200,
        wrongIssuer: 401,
        expired: 401,
        hs256: 401,
        algNone: 401,
        unknownKey: 503,
      });
    });
  });
}
