/**
 * The MCP endpoint in-process over real Request/Response objects (no Deno needed): RFC 9728
 * metadata, 401 challenges, PAT and OAuth bearer authentication (an OAuth token's session too,
 * D-118), both MCP protocol eras. Sessions and OAuth clients are GoTrue-shaped rows
 * (packages/server/test/db/auth-sessions.ts).
 */
// oxlint-disable-next-line import/no-nodejs-modules -- tests run in Node; a real wait, not a faked clock
import { setTimeout as sleep } from 'node:timers/promises';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import type { JWTPayload } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  createAgentToken,
  revokeAgentToken,
  revokeOAuthGrant,
  upsertOAuthGrant,
} from '@nett/server/access.ts';
import { createDb } from '@nett/server/db.ts';
import { createNettMcpHandler } from '../../src/server.ts';
import type { NettMcpOptions } from '../../src/server.ts';
import {
  createTestOAuthClient,
  deleteTestOAuthClients,
  endAllSessions,
  startClientSession,
  startSignInSession,
} from '../../../server/test/db/auth-sessions.ts';
import {
  TEST_DATABASE_URL,
  asUser,
  createTestUser,
  deleteTestUsers,
  testSql,
} from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { sampleUseCases } from './fakes.ts';

const RESOURCE = 'https://project.supabase.test/functions/v1/mcp';
const ISSUER = 'https://project.supabase.test/auth/v1';
const LEGACY_VERSION = '2025-06-18';
const MODERN_VERSION = '2026-07-28';
const HOUR_MS = 3_600_000;
/** The session check's deadline in the saturated-pool test, and how late its 503 may be. */
const DEADLINE_MS = 300;
const SLACK_MS = 2000;

/** 'still waiting' after `ms`, or 'stopped' once `signal` aborts; never rejects. */
async function stillWaitingAfter(ms: number, signal: AbortSignal): Promise<string> {
  try {
    return await sleep(ms, 'still waiting', { signal });
  } catch {
    return 'stopped';
  }
}

interface Keys {
  privateKey: CryptoKey;
  options: NettMcpOptions & { oauth: NonNullable<NettMcpOptions['oauth']> };
}

async function setup(): Promise<Keys> {
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'ES256', use: 'sig' };
  return {
    privateKey,
    options: {
      sql: testSql(),
      resourceUrl: RESOURCE,
      authorizationServer: ISSUER,
      oauth: { issuer: ISSUER, audience: 'authenticated', jwks: createLocalJWKSet({ keys: [jwk] }) },
      useCases: sampleUseCases(),
      appUrl: 'https://nett.example.test',
    },
  };
}

async function jwt(
  key: CryptoKey,
  claims: JWTPayload,
  opts: { issuer?: string; audience?: string; expiresIn?: string | number } = {},
) {
  return new SignJWT({ role: 'authenticated', ...claims })
    .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
    .setIssuer(opts.issuer ?? ISSUER)
    .setAudience(opts.audience ?? 'authenticated')
    .setIssuedAt()
    .setExpirationTime(opts.expiresIn ?? '5m')
    .sign(key);
}

function rpcRequest(
  token: string | null,
  method: string,
  params: Record<string, unknown>,
  era: 'legacy' | 'modern',
): Request {
  const modern = era === 'modern';
  const body = {
    jsonrpc: '2.0',
    id: 1,
    method,
    params: modern
      ? {
          ...params,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': MODERN_VERSION,
            'io.modelcontextprotocol/clientInfo': { name: 'test-client', version: '1.0.0' },
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        }
      : params,
  };
  return new Request(RESOURCE, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': modern ? MODERN_VERSION : LEGACY_VERSION,
      ...(modern
        ? { 'mcp-method': method, ...(typeof params.name === 'string' ? { 'mcp-name': params.name } : {}) }
        : {}),
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  });
}

function legacyToolBatch(token: string, calls: Record<string, unknown>[]): Request {
  const single = rpcRequest(token, 'tools/list', {}, 'legacy');
  return new Request(single.url, {
    method: 'POST',
    headers: single.headers,
    body: JSON.stringify(
      calls.map((params, i) => ({
        jsonrpc: '2.0',
        id: i + 1,
        method: 'tools/call',
        params,
      })),
    ),
  });
}

const rpcResponse = z.looseObject({
  result: z.record(z.string(), z.unknown()).optional(),
  error: z.unknown().optional(),
});
type RpcResponse = z.infer<typeof rpcResponse>;
const toolResult = z.looseObject({
  isError: z.boolean().optional(),
  structuredContent: z.unknown().optional(),
});

/** The JSON-RPC response, whether it came back as JSON or as one SSE message. */
async function rpcBody(res: Response): Promise<RpcResponse> {
  const text = await res.text();
  const sse = (res.headers.get('content-type') ?? '').includes('text/event-stream');
  const data = sse
    ? (text
        .split('\n')
        .find((line) => line.startsWith('data: '))
        ?.slice(6) ?? 'null')
    : text;
  return rpcResponse.parse(JSON.parse(data));
}

interface Call {
  name: string;
  args: unknown;
  era?: 'legacy' | 'modern';
}

async function callResult(handler: (r: Request) => Promise<Response>, token: string, call: Call) {
  const res = await handler(
    rpcRequest(token, 'tools/call', { name: call.name, arguments: call.args }, call.era ?? 'legacy'),
  );
  const body = await rpcBody(res);
  return { status: res.status, result: toolResult.optional().parse(body.result), error: body.error };
}

async function statusOf(handler: (r: Request) => Promise<Response>, token: string): Promise<number> {
  const res = await handler(rpcRequest(token, 'tools/list', {}, 'legacy'));
  return res.status;
}

async function challenge(
  handler: (r: Request) => Promise<Response>,
  token: string,
): Promise<[number, boolean]> {
  const res = await handler(rpcRequest(token, 'tools/list', {}, 'legacy'));
  return [res.status, (res.headers.get('www-authenticate') ?? '').includes('error="invalid_token"')];
}

async function auditActions(user: TestUser): Promise<string[]> {
  const rows = await testSql()<{ action: string; outcome: string }[]>`
    select action, outcome from nett.audit_log where owner_id = ${user.userId} and action like 'mcp.%' order by id`;
  return rows.map((r) => `${r.action}:${r.outcome}`);
}

describe('mcp endpoint', () => {
  let keys: Keys;
  let user: TestUser;

  beforeAll(async () => {
    keys = await setup();
    user = await createTestUser('mcp-http');
  });

  afterAll(async () => {
    await deleteTestUsers(user);
  });

  it('serves protected resource metadata without authentication', async () => {
    const handler = createNettMcpHandler(keys.options);
    const res = await handler(new Request(`${RESOURCE}/.well-known/oauth-protected-resource`));
    expect([res.status, res.headers.get('access-control-allow-origin')]).toStrictEqual([200, '*']);
    await expect(res.json()).resolves.toStrictEqual({
      resource: RESOURCE,
      authorization_servers: [ISSUER],
      bearer_methods_supported: ['header'],
      resource_name: 'Nett',
      resource_documentation: 'https://nett.example.test',
    });
  });

  it('challenges a request without a token, pointing at the metadata', async () => {
    const handler = createNettMcpHandler(keys.options);
    const res = await handler(rpcRequest(null, 'tools/list', {}, 'legacy'));
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${RESOURCE}/.well-known/oauth-protected-resource"`,
    );
  });

  it('rejects garbage tokens with invalid_token', async () => {
    const handler = createNettMcpHandler(keys.options);
    const statuses = await Promise.all(
      ['nett_pat_short', `nett_pat_${'x'.repeat(40)}`, 'abc.def.ghi', 'Bearer', 'nett_dev_x'].map(async (t) =>
        challenge(handler, t),
      ),
    );
    expect(statuses).toStrictEqual(statuses.map(() => [401, true]));
  });

  it('answers preflight requests with CORS headers', async () => {
    const handler = createNettMcpHandler(keys.options);
    const res = await handler(new Request(RESOURCE, { method: 'OPTIONS' }));
    expect([
      res.status,
      res.headers.get('access-control-allow-headers')?.includes('authorization'),
    ]).toStrictEqual([204, true]);
  });

  it('initializes and lists all 28 tools for a PAT (2025 protocol)', async () => {
    const handler = createNettMcpHandler(keys.options);
    const { token } = await asUser(user, async (ctx) =>
      createAgentToken(ctx, { name: 'Lister', scope: 'read' }),
    );
    const init = await rpcBody(
      await handler(
        rpcRequest(
          token,
          'initialize',
          { protocolVersion: LEGACY_VERSION, capabilities: {}, clientInfo: { name: 't', version: '1' } },
          'legacy',
        ),
      ),
    );
    expect(init.result).toMatchObject({ serverInfo: { name: 'nett' }, capabilities: { tools: {} } });
    expect(z.looseObject({ instructions: z.string() }).parse(init.result).instructions).toContain(
      'minor units',
    );
    const list = await rpcBody(await handler(rpcRequest(token, 'tools/list', {}, 'legacy')));
    expect(z.looseObject({ tools: z.array(z.unknown()) }).parse(list.result).tools).toHaveLength(28);
  });

  it('calls a tool on both protocol eras and audits each call', async () => {
    const handler = createNettMcpHandler(keys.options);
    const { token, item } = await asUser(user, async (ctx) =>
      createAgentToken(ctx, { name: 'Caller', scope: 'read' }),
    );
    const legacy = await callResult(handler, token, { name: 'get_safe_to_spend', args: {}, era: 'legacy' });
    const modern = await callResult(handler, token, { name: 'get_safe_to_spend', args: {}, era: 'modern' });
    expect(legacy.result?.structuredContent).toMatchObject({
      today: { formatted: 'Rs 2,500.00' },
      provisional: true,
    });
    expect(modern.result?.structuredContent).toStrictEqual(legacy.result?.structuredContent);
    const rows = await testSql()<{ n: number }[]>`
      select count(*)::integer as n from nett.audit_log
      where owner_id = ${user.userId} and actor_id = ${item.id} and action = 'mcp.get_safe_to_spend' and outcome = 'ok'`;
    expect(rows[0]!.n).toBe(2);
  });

  it('denies a write with a read PAT over HTTP, and 401s once the PAT is revoked', async () => {
    const handler = createNettMcpHandler(keys.options);
    const { token, item } = await asUser(user, async (ctx) =>
      createAgentToken(ctx, { name: 'Revoked soon', scope: 'read' }),
    );
    const denied = await callResult(handler, token, {
      name: 'undo_rule',
      args: { ruleId: crypto.randomUUID() },
    });
    expect(denied.result).toMatchObject({ isError: true });
    await asUser(user, async (ctx) => revokeAgentToken(ctx, item.id));
    const after = await handler(
      rpcRequest(token, 'tools/call', { name: 'get_goals', arguments: {} }, 'legacy'),
    );
    expect(after.status).toBe(401);
  });

  it('401s an expired PAT', async () => {
    const handler = createNettMcpHandler(keys.options);
    const longAgo = new Date(Date.now() - 30 * 86_400_000);
    const { token } = await asUser(
      user,
      async (ctx) => createAgentToken(ctx, { name: 'Expired', scope: 'read_write', expiresInDays: 1 }),
      { now: longAgo },
    );
    const res = await handler(rpcRequest(token, 'tools/list', {}, 'legacy'));
    expect(res.status).toBe(401);
  });
});

/** The answer to tools/list: status, the challenge's error code, and the JSON error body if any. */
async function refusalOf(
  handler: (r: Request) => Promise<Response>,
  token: string,
): Promise<{ status: number; challenge: string | null; retryAfter: string | null; body: unknown }> {
  const res = await handler(rpcRequest(token, 'tools/list', {}, 'legacy'));
  const text = await res.text();
  return {
    status: res.status,
    challenge: res.headers.get('www-authenticate'),
    retryAfter: res.headers.get('retry-after'),
    body: res.status === 200 ? null : (JSON.parse(text) as unknown),
  };
}

/** The 401 an expired token gets: also what a token whose session has ended gets (D-118). */
const ENDED = {
  status: 401,
  error: 'invalid_token',
  description: 'The access token is invalid, revoked or expired.',
};

function endedShape(refusal: { status: number; body: unknown }) {
  const body = z.looseObject({ error: z.string(), error_description: z.string() }).safeParse(refusal.body);
  return body.success
    ? { status: refusal.status, error: body.data.error, description: body.data.error_description }
    : { status: refusal.status, error: null, description: null };
}

describe('mcp endpoint with OAuth access tokens', () => {
  let keys: Keys;
  let user: TestUser;
  let other: TestUser;
  const clients: string[] = [];

  beforeAll(async () => {
    keys = await setup();
    user = await createTestUser('mcp-oauth');
    other = await createTestUser('mcp-oauth-other');
  });

  afterAll(async () => {
    await deleteTestOAuthClients(...clients);
    await deleteTestUsers(user, other);
  });

  /** A registered client (GoTrue's id, the token's `client_id`) with a live grant session for `who`. */
  async function connect(who: TestUser): Promise<{ clientId: string; sessionId: string }> {
    const clientId = await createTestOAuthClient();
    clients.push(clientId);
    return { clientId, sessionId: await startClientSession(who, clientId) };
  }

  it('accepts a verified token whose session is live and whose client has an active grant, with the grant scope', async () => {
    const handler = createNettMcpHandler(keys.options);
    const { clientId, sessionId } = await connect(user);
    await asUser(user, async (ctx) =>
      upsertOAuthGrant(ctx, { clientId, clientName: 'Sample Agent', scope: 'read' }),
    );
    const token = await jwt(keys.privateKey, {
      sub: user.userId,
      client_id: clientId,
      session_id: sessionId,
    });
    const read = await callResult(handler, token, { name: 'get_balances', args: {} });
    const write = await callResult(handler, token, {
      name: 'record_cash_count',
      args: { countedMinor: 100 },
    });
    expect(read.result?.isError).toBeUndefined();
    expect(write.result).toMatchObject({ isError: true });
    const actions = await auditActions(user);
    expect(actions.slice(-2)).toStrictEqual(['mcp.get_balances:ok', 'mcp.record_cash_count:denied']);
  });

  it('refuses tokens that fail any check', async () => {
    const handler = createNettMcpHandler(keys.options);
    const { clientId, sessionId } = await connect(user);
    const ungranted = await connect(user);
    await asUser(user, async (ctx) =>
      upsertOAuthGrant(ctx, { clientId, clientName: null, scope: 'read_write' }),
    );
    const claims = { sub: user.userId, client_id: clientId, session_id: sessionId };
    const otherKey = await generateKeyPair('ES256');
    const hs = await new SignJWT({ ...claims, role: 'authenticated' })
      .setProtectedHeader({ alg: 'HS256', kid: 'test-key' })
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('a-shared-secret-of-sufficient-length!!'));
    const tokens = [
      await jwt(keys.privateKey, { sub: user.userId, session_id: sessionId }), // a sign-in: no client_id
      await jwt(keys.privateKey, {
        sub: user.userId,
        client_id: ungranted.clientId,
        session_id: ungranted.sessionId,
      }), // a live session, no grant
      await jwt(keys.privateKey, claims, { issuer: 'https://evil.test/auth/v1' }),
      await jwt(keys.privateKey, claims, { audience: 'anon' }),
      await jwt(keys.privateKey, claims, { expiresIn: Math.floor(Date.now() / 1000) - 60 }),
      await jwt(otherKey.privateKey, claims),
      await jwt(keys.privateKey, { ...claims, sub: 'not-a-uuid' }),
      await jwt(keys.privateKey, { ...claims, role: 'service_role' }),
      hs,
    ];
    const statuses = await Promise.all(tokens.map(async (t) => statusOf(handler, t)));
    expect(statuses).toStrictEqual(tokens.map(() => 401));
  });

  it("never lets a client use another user's grant, even with that user's own live session for the client", async () => {
    const handler = createNettMcpHandler(keys.options);
    const { clientId } = await connect(user);
    const theirSession = await startClientSession(other, clientId);
    await asUser(user, async (ctx) =>
      upsertOAuthGrant(ctx, { clientId, clientName: null, scope: 'read_write' }),
    );
    const token = await jwt(keys.privateKey, {
      sub: other.userId,
      client_id: clientId,
      session_id: theirSession,
    });
    const res = await handler(rpcRequest(token, 'tools/list', {}, 'legacy'));
    // Refused by the grant (the session is live and theirs): the challenge names the grant.
    expect([res.status, res.headers.get('www-authenticate')?.includes('No active Nett grant')]).toStrictEqual(
      [401, true],
    );
  });

  it('401s once the grant is revoked', async () => {
    const handler = createNettMcpHandler(keys.options);
    const { clientId, sessionId } = await connect(user);
    const grant = await asUser(user, async (ctx) =>
      upsertOAuthGrant(ctx, { clientId, clientName: null, scope: 'read' }),
    );
    const token = await jwt(keys.privateKey, {
      sub: user.userId,
      client_id: clientId,
      session_id: sessionId,
    });
    const before = await handler(rpcRequest(token, 'tools/list', {}, 'legacy'));
    await asUser(user, async (ctx) => revokeOAuthGrant(ctx, grant.id));
    const after = await handler(rpcRequest(token, 'tools/list', {}, 'legacy'));
    expect([before.status, after.status]).toStrictEqual([200, 401]);
    expect(after.headers.get('www-authenticate')).toContain('No active Nett grant');
  });
});

/**
 * An OAuth client's token stops working once its session ends (D-118), as the app's does (D-090):
 * after Sign out everywhere, account deletion or the session's end time, not up to an hour later
 * when the token expires. Asked after the token and before the grant. PATs have no session.
 */
describe("mcp endpoint and an OAuth client's session (D-118)", () => {
  let keys: Keys;
  const users: TestUser[] = [];
  const clients: string[] = [];

  beforeAll(async () => {
    keys = await setup();
  });

  afterAll(async () => {
    await deleteTestOAuthClients(...clients);
    await deleteTestUsers(...users);
  });

  async function person(label: string): Promise<TestUser> {
    const created = await createTestUser(label);
    users.push(created);
    return created;
  }

  /** A client connected by `who` with `scope`: a live grant session and an active Nett grant. */
  async function connected(
    who: TestUser,
    scope: 'read' | 'read_write' = 'read',
  ): Promise<{ clientId: string; sessionId: string; token: string }> {
    const clientId = await createTestOAuthClient();
    clients.push(clientId);
    const sessionId = await startClientSession(who, clientId);
    await asUser(who, async (ctx) => upsertOAuthGrant(ctx, { clientId, clientName: 'Sample Agent', scope }));
    const token = await jwt(keys.privateKey, { sub: who.userId, client_id: clientId, session_id: sessionId });
    return { clientId, sessionId, token };
  }

  it('refuses an OAuth token at once when the person signs out everywhere, while their PAT still works', async () => {
    const handler = createNettMcpHandler(keys.options);
    const owner = await person('mcp-session-signout');
    const app = await connected(owner);
    const { token: pat } = await asUser(owner, async (ctx) =>
      createAgentToken(ctx, { name: 'Still here', scope: 'read' }),
    );
    const before = await Promise.all([statusOf(handler, app.token), statusOf(handler, pat)]);
    await endAllSessions(owner);
    const oauthAfter = endedShape(await refusalOf(handler, app.token));
    const patAfter = await statusOf(handler, pat);
    expect({ before, oauthAfter, patAfter }).toStrictEqual({
      before: [200, 200],
      oauthAfter: ENDED,
      patAfter: 200,
    });
  });

  it('refuses every token of a deleted account (its sessions go with it)', async () => {
    const handler = createNettMcpHandler(keys.options);
    const owner = await person('mcp-session-deleted');
    const app = await connected(owner);
    const before = await statusOf(handler, app.token);
    await deleteTestUsers(owner);
    expect([before, endedShape(await refusalOf(handler, app.token))]).toStrictEqual([200, ENDED]);
  });

  it('refuses a token whose session is not its user’s live grant session for its client', async () => {
    const handler = createNettMcpHandler(keys.options);
    const owner = await person('mcp-session-owner');
    const stranger = await person('mcp-session-stranger');
    const app = await connected(owner);
    const elsewhere = await connected(owner);
    const signIn = await startSignInSession(owner);
    const strangers = await startClientSession(stranger, app.clientId);
    const timedOut = await startClientSession(owner, app.clientId, {
      notAfter: new Date(Date.now() - HOUR_MS),
    });
    // A grant alone is no longer enough: this one's client id isn't GoTrue's (not a UUID), so no
    // session can ever be its.
    const legacyClient = `client-${crypto.randomUUID()}`;
    await asUser(owner, async (ctx) =>
      upsertOAuthGrant(ctx, { clientId: legacyClient, clientName: null, scope: 'read' }),
    );
    const base = { sub: owner.userId, client_id: app.clientId };
    const cases: Record<string, JWTPayload> = {
      'a sign-in session': { ...base, session_id: signIn },
      'another client’s session': { ...base, session_id: elsewhere.sessionId },
      'another person’s session for the same client': { ...base, session_id: strangers },
      'a session past its end time': { ...base, session_id: timedOut },
      'a session that never existed': { ...base, session_id: crypto.randomUUID() },
      'no session': base,
      'a session id that is not a UUID': { ...base, session_id: 'not-a-session' },
      'a client id that is not GoTrue’s': { ...base, client_id: legacyClient, session_id: app.sessionId },
    };
    const answers = Object.fromEntries(
      await Promise.all(
        Object.entries(cases).map(
          async ([name, claims]): Promise<[string, ReturnType<typeof endedShape>]> => [
            name,
            endedShape(await refusalOf(handler, await jwt(keys.privateKey, claims))),
          ],
        ),
      ),
    );
    expect(answers).toStrictEqual(Object.fromEntries(Object.keys(cases).map((name) => [name, ENDED])));
    // The control: the same client's own live session passes.
    await expect(statusOf(handler, app.token)).resolves.toBe(200);
  });

  it('refuses an ended session before the grant: the grant is never marked as used', async () => {
    const handler = createNettMcpHandler(keys.options);
    const owner = await person('mcp-session-order');
    const app = await connected(owner);
    await endAllSessions(owner);
    const refused = endedShape(await refusalOf(handler, app.token));
    const grants = await testSql()<{ last_used_at: Date | null }[]>`
      select last_used_at from nett.oauth_grants where owner_id = ${owner.userId} and client_id = ${app.clientId}`;
    expect({ refused, grants: [...grants] }).toStrictEqual({
      refused: ENDED,
      grants: [{ last_used_at: null }],
    });
  });

  it('refuses an oversized feed preview without touching the live OAuth grant', async () => {
    const handler = createNettMcpHandler(keys.options);
    const owner = await person('mcp-feed-preview-limit');
    const app = await connected(owner, 'read_write');
    const response = await handler(
      rpcRequest(
        app.token,
        'tools/call',
        {
          name: 'preview_bank_feed',
          arguments: { padding: 'x'.repeat(96 * 1024) },
        },
        'legacy',
      ),
    );
    await expect(response.text()).resolves.toContain('96 KiB');
    await expect(testSql()`
      select last_used_at from nett.oauth_grants where owner_id = ${owner.userId} and client_id = ${app.clientId}
    `).resolves.toMatchObject([{ last_used_at: null }]);
  });

  it('refuses malformed preview input inside a legacy array without using the OAuth grant', async () => {
    const handler = createNettMcpHandler(keys.options);
    const owner = await person('mcp-feed-legacy-preview');
    const app = await connected(owner, 'read_write');
    const response = await handler(
      legacyToolBatch(app.token, [{ name: 'preview_bank_feed', arguments: {} }]),
    );
    await expect(response.text()).resolves.toContain('invalid input.');
    await expect(testSql()`
      select last_used_at from nett.oauth_grants where owner_id = ${owner.userId} and client_id = ${app.clientId}
    `).resolves.toMatchObject([{ last_used_at: null }]);
  });

  it('records credential usage for an ordinary tool batched with a preview', async () => {
    const handler = createNettMcpHandler(keys.options);
    const owner = await person('mcp-feed-mixed-preview');
    const app = await connected(owner, 'read_write');
    const response = await handler(
      legacyToolBatch(app.token, [
        { name: 'preview_bank_feed', arguments: {} },
        { name: 'get_balances', arguments: {} },
      ]),
    );
    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toContain('accounts');
    await expect(testSql()`
      select last_used_at is not null as used from nett.oauth_grants
      where owner_id = ${owner.userId} and client_id = ${app.clientId}
    `).resolves.toMatchObject([{ used: true }]);
  });

  it('refuses the ordinary tool in a large mixed batch if the session ends after initial auth', async () => {
    const owner = await person('mcp-feed-mixed-signout');
    const app = await connected(owner, 'read_write');
    const { oauth } = keys.options;
    const jwks = vi
      .fn<typeof oauth.jwks>(oauth.jwks)
      .mockImplementationOnce(oauth.jwks)
      .mockImplementationOnce(async (header, token) => {
        await endAllSessions(owner);
        return oauth.jwks(header, token);
      });
    const handler = createNettMcpHandler({ ...keys.options, oauth: { ...oauth, jwks } });
    const response = await handler(
      legacyToolBatch(app.token, [
        { name: 'preview_bank_feed', arguments: { padding: 'x'.repeat(100 * 1024) } },
        { name: 'get_balances', arguments: {} },
      ]),
    );
    expect([response.status, jwks.mock.calls.length]).toStrictEqual([401, 2]);
    await expect(testSql()`
      select last_used_at from nett.oauth_grants where owner_id = ${owner.userId} and client_id = ${app.clientId}
    `).resolves.toMatchObject([{ last_used_at: null }]);
  });

  it('preserves the HTTP retry response when auth becomes unavailable for a large import', async () => {
    const owner = await person('mcp-large-import-auth');
    const app = await connected(owner, 'read_write');
    const { oauth } = keys.options;
    const jwks = vi
      .fn<typeof oauth.jwks>(oauth.jwks)
      .mockImplementationOnce(oauth.jwks)
      .mockRejectedValueOnce(new TypeError('Synthetic key-set outage'));
    const handler = createNettMcpHandler({
      ...keys.options,
      oauth: { ...oauth, jwks },
    });
    const response = await handler(
      rpcRequest(
        app.token,
        'tools/call',
        {
          name: 'import_statement',
          arguments: { fileBase64: 'a'.repeat(100 * 1024) },
        },
        'legacy',
      ),
    );
    expect({
      checks: jwks.mock.calls.length,
      status: response.status,
      retryAfter: response.headers.get('retry-after'),
      challenge: response.headers.get('www-authenticate'),
    }).toStrictEqual({ checks: 2, status: 503, retryAfter: '5', challenge: null });
    await expect(response.text()).resolves.toContain('temporarily_unavailable');
  });

  it('answers 503 with Retry-After, never 401, when the database refuses the session check with an error of its own', async () => {
    const missing = new URL(TEST_DATABASE_URL);
    missing.pathname = `/mcp_session_missing_${crypto.randomUUID().replaceAll('-', '')}`;
    const sql = createDb(missing.toString(), { max: 1 });
    const reported: Error[] = [];
    try {
      const handler = createNettMcpHandler({
        ...keys.options,
        sql,
        onSessionCheckError: (error) => {
          reported.push(error);
        },
      });
      const token = await jwt(keys.privateKey, {
        sub: crypto.randomUUID(),
        client_id: crypto.randomUUID(),
        session_id: crypto.randomUUID(),
      });
      const refusal = await refusalOf(handler, token);
      expect({ ...refusal, reported: reported.length }).toStrictEqual({
        status: 503,
        challenge: null,
        retryAfter: '5',
        body: {
          error: 'temporarily_unavailable',
          error_description: 'Nett could not check the access token just now. Try again in a few seconds.',
        },
        reported: 1,
      });
    } finally {
      await sql.end({ timeout: 0 });
    }
  });

  it(`answers 503 within its deadline when every pool connection is busy, instead of waiting for one`, async () => {
    const owner = await person('mcp-session-saturated');
    const app = await connected(owner);
    // The Edge function's pool has two connections; here one, held by another request's work.
    const sql = createDb(TEST_DATABASE_URL, { max: 1 });
    const busy = await sql.reserve();
    const reported: Error[] = [];
    const handler = createNettMcpHandler({
      ...keys.options,
      sql,
      sessionCheckTimeoutMs: DEADLINE_MS,
      onSessionCheckError: (error) => {
        reported.push(error);
      },
    });
    const pending = refusalOf(handler, app.token);
    const stopWaiting = new AbortController();
    try {
      const waited = stillWaitingAfter(DEADLINE_MS + SLACK_MS, stopWaiting.signal);
      const first = await Promise.race([pending.then((r) => [r.status, r.retryAfter]), waited]);
      expect({ first, reported: reported.length }).toStrictEqual({ first: [503, '5'], reported: 1 });
    } finally {
      stopWaiting.abort();
      busy.release();
      await pending;
      await sql.end({ timeout: 0 });
    }
  });
});
