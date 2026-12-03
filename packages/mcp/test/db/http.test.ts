/**
 * The MCP endpoint in-process over real Request/Response objects (no Deno needed): RFC 9728
 * metadata, 401 challenges, PAT and OAuth bearer authentication, both MCP protocol eras.
 */
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import type { JWTPayload } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  createAgentToken,
  revokeAgentToken,
  revokeOAuthGrant,
  upsertOAuthGrant,
} from '@nett/server/access.ts';
import { createNettMcpHandler } from '../../src/server.ts';
import type { NettMcpOptions } from '../../src/server.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { sampleUseCases } from './fakes.ts';

const RESOURCE = 'https://project.supabase.test/functions/v1/mcp';
const ISSUER = 'https://project.supabase.test/auth/v1';
const LEGACY_VERSION = '2025-06-18';
const MODERN_VERSION = '2026-07-28';

interface Keys {
  privateKey: CryptoKey;
  options: NettMcpOptions;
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

  it('initializes and lists all 19 tools for a PAT (2025 protocol)', async () => {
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
    expect(z.looseObject({ tools: z.array(z.unknown()) }).parse(list.result).tools).toHaveLength(19);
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

describe('mcp endpoint with OAuth access tokens', () => {
  let keys: Keys;
  let user: TestUser;
  let other: TestUser;

  beforeAll(async () => {
    keys = await setup();
    user = await createTestUser('mcp-oauth');
    other = await createTestUser('mcp-oauth-other');
  });

  afterAll(async () => {
    await deleteTestUsers(user, other);
  });

  it('accepts a verified token whose client has an active grant, with the grant scope', async () => {
    const handler = createNettMcpHandler(keys.options);
    const clientId = `client-${crypto.randomUUID()}`;
    await asUser(user, async (ctx) =>
      upsertOAuthGrant(ctx, { clientId, clientName: 'Sample Agent', scope: 'read' }),
    );
    const token = await jwt(keys.privateKey, { sub: user.userId, client_id: clientId });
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
    const clientId = `client-${crypto.randomUUID()}`;
    await asUser(user, async (ctx) =>
      upsertOAuthGrant(ctx, { clientId, clientName: null, scope: 'read_write' }),
    );
    const otherKey = await generateKeyPair('ES256');
    const hs = await new SignJWT({ sub: user.userId, client_id: clientId, role: 'authenticated' })
      .setProtectedHeader({ alg: 'HS256', kid: 'test-key' })
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('a-shared-secret-of-sufficient-length!!'));
    const tokens = [
      await jwt(keys.privateKey, { sub: user.userId }), // a session token: no client_id
      await jwt(keys.privateKey, { sub: user.userId, client_id: 'client-without-grant' }),
      await jwt(
        keys.privateKey,
        { sub: user.userId, client_id: clientId },
        { issuer: 'https://evil.test/auth/v1' },
      ),
      await jwt(keys.privateKey, { sub: user.userId, client_id: clientId }, { audience: 'anon' }),
      await jwt(
        keys.privateKey,
        { sub: user.userId, client_id: clientId },
        { expiresIn: Math.floor(Date.now() / 1000) - 60 },
      ),
      await jwt(otherKey.privateKey, { sub: user.userId, client_id: clientId }),
      await jwt(keys.privateKey, { sub: 'not-a-uuid', client_id: clientId }),
      await jwt(keys.privateKey, { sub: user.userId, client_id: clientId, role: 'service_role' }),
      hs,
    ];
    const statuses = await Promise.all(tokens.map(async (t) => statusOf(handler, t)));
    expect(statuses).toStrictEqual(tokens.map(() => 401));
  });

  it("never lets a client use another user's grant", async () => {
    const handler = createNettMcpHandler(keys.options);
    const clientId = `client-${crypto.randomUUID()}`;
    await asUser(user, async (ctx) =>
      upsertOAuthGrant(ctx, { clientId, clientName: null, scope: 'read_write' }),
    );
    const token = await jwt(keys.privateKey, { sub: other.userId, client_id: clientId });
    const res = await handler(rpcRequest(token, 'tools/list', {}, 'legacy'));
    expect(res.status).toBe(401);
  });

  it('401s once the grant is revoked', async () => {
    const handler = createNettMcpHandler(keys.options);
    const clientId = `client-${crypto.randomUUID()}`;
    const grant = await asUser(user, async (ctx) =>
      upsertOAuthGrant(ctx, { clientId, clientName: null, scope: 'read' }),
    );
    const token = await jwt(keys.privateKey, { sub: user.userId, client_id: clientId });
    const before = await handler(rpcRequest(token, 'tools/list', {}, 'legacy'));
    await asUser(user, async (ctx) => revokeOAuthGrant(ctx, grant.id));
    const after = await handler(rpcRequest(token, 'tools/list', {}, 'legacy'));
    expect([before.status, after.status]).toStrictEqual([200, 401]);
    expect(after.headers.get('www-authenticate')).toContain('No active Nett grant');
  });
});
