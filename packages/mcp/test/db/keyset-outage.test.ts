/**
 * When Supabase Auth's key set cannot be read (an outage, a 429, junk, a timeout), an OAuth access
 * token cannot be checked either way: the endpoint answers 503 with Retry-After, never 401
 * invalid_token, so an MCP client retries instead of dropping or re-authorising its connection.
 * Tokens that really are bad still get invalid_token. The key set here is jose's real
 * createRemoteJWKSet with its fetch replaced.
 */
import { SignJWT, createRemoteJWKSet, customFetch, exportJWK, generateKeyPair } from 'jose';
import type { FetchImplementation, JWK, JWTPayload } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { upsertOAuthGrant } from '@nett/server/access.ts';
import { createNettMcpHandler } from '../../src/server.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { sampleUseCases } from './fakes.ts';

const RESOURCE = 'https://project.supabase.test/functions/v1/mcp';
const ISSUER = 'https://project.supabase.test/auth/v1';
const JWKS_URL = new URL(`${ISSUER}/.well-known/jwks.json`);

interface Outcome {
  status: number;
  retryAfter: string | null;
  challenge: string | null;
  error: unknown;
}

/** The handler with a remote key set whose every fetch is `fetchKeys`. */
function handlerWith(fetchKeys: FetchImplementation) {
  return createNettMcpHandler({
    sql: testSql(),
    resourceUrl: RESOURCE,
    authorizationServer: ISSUER,
    oauth: {
      issuer: ISSUER,
      audience: 'authenticated',
      jwks: createRemoteJWKSet(JWKS_URL, { [customFetch]: fetchKeys }),
    },
    useCases: sampleUseCases(),
    appUrl: 'https://nett.example.test',
  });
}

async function outcomeOf(handler: ReturnType<typeof handlerWith>, token: string): Promise<Outcome> {
  const res = await handler(
    new Request(RESOURCE, {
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
  };
}

async function signed(key: CryptoKey, claims: JWTPayload, kid: string, expiresIn: string | number = '5m') {
  return new SignJWT({ role: 'authenticated', ...claims })
    .setProtectedHeader({ alg: 'ES256', kid })
    .setIssuer(ISSUER)
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(key);
}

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

describe('the MCP endpoint when the Auth key set cannot be read', () => {
  let user: TestUser;
  let privateKey: CryptoKey;
  let otherKey: CryptoKey;
  let jwk: JWK;
  let clientId: string;

  beforeAll(async () => {
    user = await createTestUser('mcp-keyset');
    const pair = await generateKeyPair('ES256', { extractable: true });
    const other = await generateKeyPair('ES256');
    ({ privateKey } = pair);
    ({ privateKey: otherKey } = other);
    jwk = { ...(await exportJWK(pair.publicKey)), kid: 'live-key', alg: 'ES256', use: 'sig' };
    clientId = `client-${crypto.randomUUID()}`;
    await asUser(user, async (ctx) =>
      upsertOAuthGrant(ctx, { clientId, clientName: 'Agent', scope: 'read' }),
    );
  });

  afterAll(async () => {
    await deleteTestUsers(user);
  });

  /** The key set answering with the live key. */
  const healthy: FetchImplementation = async () => Response.json({ keys: [jwk] });

  it.each(OUTAGES)(
    'answers 503 with Retry-After, not invalid_token, when it %s',
    async (_what, fetchKeys) => {
      const token = await signed(privateKey, { sub: user.userId, client_id: clientId }, 'live-key');
      await expect(outcomeOf(handlerWith(fetchKeys), token)).resolves.toStrictEqual({
        status: 503,
        retryAfter: '5',
        challenge: null,
        error: 'temporarily_unavailable',
      });
    },
  );

  it('accepts the same token once the key set answers', async () => {
    const token = await signed(privateKey, { sub: user.userId, client_id: clientId }, 'live-key');
    await expect(outcomeOf(handlerWith(healthy), token)).resolves.toMatchObject({ status: 200 });
  });

  it('still answers invalid_token for a bad signature, an expired token or an unknown key', async () => {
    const claims = { sub: user.userId, client_id: clientId };
    const tokens = await Promise.all([
      signed(otherKey, claims, 'live-key'),
      signed(privateKey, claims, 'live-key', Math.floor(Date.now() / 1000) - 60),
      signed(privateKey, claims, 'retired-key'),
    ]);
    const outcomes = await Promise.all(tokens.map(async (t) => outcomeOf(handlerWith(healthy), t)));
    expect(outcomes.map((o) => [o.status, o.error, o.retryAfter])).toStrictEqual(
      tokens.map(() => [401, 'invalid_token', null]),
    );
  });
});
