/**
 * Parity: RFC 9728 metadata, CORS, 401 challenges, PAT and OAuth bearer authentication, and both
 * MCP protocol eras (docs/mcp-server.md §2, §3). Sessions and OAuth clients are GoTrue-shaped rows
 * (packages/server/test/db/auth-sessions.ts).
 */
import { SignJWT, generateKeyPair } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  createAgentToken,
  revokeAgentToken,
  revokeOAuthGrant,
  upsertOAuthGrant,
} from '@nett/server/access.ts';
import { CORS, listedTools } from '../../src/server.ts';
import {
  createTestOAuthClient,
  deleteTestOAuthClients,
  startClientSession,
} from '../../../server/test/db/auth-sessions.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import type { McpHost } from './host.ts';
import { APP_URL, ISSUER, LEGACY_VERSION, auditActions, hostKit, jwt, rpcBody, setupKeys } from './kit.ts';
import type { Keys } from './kit.ts';

export function describeAuthParity(host: McpHost): void {
  const kit = hostKit(host);

  describe(`the MCP endpoint on ${host.name}`, () => {
    let keys: Keys;
    let user: TestUser;

    beforeAll(async () => {
      keys = await setupKeys(host);
      user = await createTestUser('mcp-http');
    });

    afterAll(async () => {
      await deleteTestUsers(user);
    });

    it('serves protected resource metadata without authentication at every path the host names', async () => {
      const handler = host.handler(keys.options);
      const documents = await Promise.all(
        host.metadataPaths.map(async (path) => {
          const res = await handler(new Request(`${kit.origin}${path}`));
          return {
            status: res.status,
            allowOrigin: res.headers.get('access-control-allow-origin'),
            body: (await res.json()) as unknown,
          };
        }),
      );
      const expected = {
        status: 200,
        allowOrigin: '*',
        body: {
          resource: host.resource,
          authorization_servers: [ISSUER],
          bearer_methods_supported: ['header'],
          resource_name: 'Nett',
          resource_documentation: APP_URL,
        },
      };
      expect(documents).toStrictEqual(host.metadataPaths.map(() => expected));
    });

    it('challenges a request without a token, pointing at the metadata', async () => {
      const handler = host.handler(keys.options);
      const res = await handler(kit.rpcRequest(null, 'tools/list', {}, 'legacy'));
      expect(res.status).toBe(401);
      expect(res.headers.get('www-authenticate')).toBe(
        `Bearer resource_metadata="${host.resource}/.well-known/oauth-protected-resource"`,
      );
    });

    it('rejects garbage tokens with invalid_token', async () => {
      const handler = host.handler(keys.options);
      const statuses = await Promise.all(
        ['nett_pat_short', `nett_pat_${'x'.repeat(40)}`, 'abc.def.ghi', 'Bearer', 'nett_dev_x'].map(
          async (t) => kit.challenge(handler, t),
        ),
      );
      expect(statuses).toStrictEqual(statuses.map(() => [401, true]));
    });

    it("answers preflight requests with packages/mcp's CORS headers, and only the host's own besides", async () => {
      const handler = host.handler(keys.options);
      const res = await handler(
        new Request(host.resource, {
          method: 'OPTIONS',
          headers: {
            origin: 'https://agent.example.test',
            'access-control-request-method': 'POST',
            'access-control-request-headers': 'authorization, content-type',
          },
        }),
      );
      const cors = Object.fromEntries(
        [...res.headers].filter(([name]) => name.startsWith('access-control-')),
      );
      expect({ status: res.status, cors }).toStrictEqual({
        status: 204,
        cors: { ...CORS, ...host.preflightExtras },
      });
    });

    it('initializes and lists all 28 tools for a PAT (2025 protocol), exactly as packages/mcp lists them', async () => {
      const handler = host.handler(keys.options);
      const { token } = await asUser(user, async (ctx) =>
        createAgentToken(ctx, { name: 'Lister', scope: 'read' }),
      );
      const init = await rpcBody(
        await handler(
          kit.rpcRequest(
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
      const list = await rpcBody(await handler(kit.rpcRequest(token, 'tools/list', {}, 'legacy')));
      const { tools } = z.looseObject({ tools: z.array(z.unknown()) }).parse(list.result);
      expect(tools).toHaveLength(28);
      expect(tools).toStrictEqual(listedTools());
    });

    it('calls a tool on both protocol eras and audits each call', async () => {
      const handler = host.handler(keys.options);
      const { token, item } = await asUser(user, async (ctx) =>
        createAgentToken(ctx, { name: 'Caller', scope: 'read' }),
      );
      const legacy = await kit.callResult(handler, token, {
        name: 'get_safe_to_spend',
        args: {},
        era: 'legacy',
      });
      const modern = await kit.callResult(handler, token, {
        name: 'get_safe_to_spend',
        args: {},
        era: 'modern',
      });
      expect(legacy.result?.structuredContent).toMatchObject({
        today: { formatted: 'Rs 2,500.00' },
        state: 'normal',
      });
      expect(modern.result?.structuredContent).toStrictEqual(legacy.result?.structuredContent);
      const rows = await testSql()<{ n: number }[]>`
        select count(*)::integer as n from nett.audit_log
        where owner_id = ${user.userId} and actor_id = ${item.id} and action = 'mcp.get_safe_to_spend' and outcome = 'ok'`;
      expect(rows[0]!.n).toBe(2);
    });

    it('denies a write with a read PAT over HTTP, and 401s once the PAT is revoked', async () => {
      const handler = host.handler(keys.options);
      const { token, item } = await asUser(user, async (ctx) =>
        createAgentToken(ctx, { name: 'Revoked soon', scope: 'read' }),
      );
      const denied = await kit.callResult(handler, token, {
        name: 'undo_rule',
        args: { ruleId: crypto.randomUUID() },
      });
      expect(denied.result).toMatchObject({ isError: true });
      await asUser(user, async (ctx) => revokeAgentToken(ctx, item.id));
      const after = await handler(
        kit.rpcRequest(token, 'tools/call', { name: 'get_goals', arguments: {} }, 'legacy'),
      );
      expect(after.status).toBe(401);
    });

    it('401s an expired PAT', async () => {
      const handler = host.handler(keys.options);
      const longAgo = new Date(Date.now() - 30 * 86_400_000);
      const { token } = await asUser(
        user,
        async (ctx) => createAgentToken(ctx, { name: 'Expired', scope: 'read_write', expiresInDays: 1 }),
        { now: longAgo },
      );
      const res = await handler(kit.rpcRequest(token, 'tools/list', {}, 'legacy'));
      expect(res.status).toBe(401);
    });
  });

  describe(`the MCP endpoint on ${host.name} with OAuth access tokens`, () => {
    let keys: Keys;
    let user: TestUser;
    let other: TestUser;
    const clients: string[] = [];

    beforeAll(async () => {
      keys = await setupKeys(host);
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
      const handler = host.handler(keys.options);
      const { clientId, sessionId } = await connect(user);
      await asUser(user, async (ctx) =>
        upsertOAuthGrant(ctx, { clientId, clientName: 'Sample Agent', scope: 'read' }),
      );
      const token = await jwt(keys.privateKey, {
        sub: user.userId,
        client_id: clientId,
        session_id: sessionId,
      });
      const read = await kit.callResult(handler, token, { name: 'get_balances', args: {} });
      const write = await kit.callResult(handler, token, {
        name: 'record_cash_count',
        args: { countedMinor: 100 },
      });
      expect(read.result?.isError).toBeUndefined();
      expect(write.result).toMatchObject({ isError: true });
      const actions = await auditActions(user);
      expect(actions.slice(-2)).toStrictEqual(['mcp.get_balances:ok', 'mcp.record_cash_count:denied']);
    });

    it('refuses tokens that fail any check', async () => {
      const handler = host.handler(keys.options);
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
      const statuses = await Promise.all(tokens.map(async (t) => kit.statusOf(handler, t)));
      expect(statuses).toStrictEqual(tokens.map(() => 401));
    });

    it("never lets a client use another user's grant, even with that user's own live session for the client", async () => {
      const handler = host.handler(keys.options);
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
      const res = await handler(kit.rpcRequest(token, 'tools/list', {}, 'legacy'));
      // Refused by the grant (the session is live and theirs): the challenge names the grant.
      expect([
        res.status,
        res.headers.get('www-authenticate')?.includes('No active Nett grant'),
      ]).toStrictEqual([401, true]);
    });

    it('401s once the grant is revoked', async () => {
      const handler = host.handler(keys.options);
      const { clientId, sessionId } = await connect(user);
      const grant = await asUser(user, async (ctx) =>
        upsertOAuthGrant(ctx, { clientId, clientName: null, scope: 'read' }),
      );
      const token = await jwt(keys.privateKey, {
        sub: user.userId,
        client_id: clientId,
        session_id: sessionId,
      });
      const before = await handler(kit.rpcRequest(token, 'tools/list', {}, 'legacy'));
      await asUser(user, async (ctx) => revokeOAuthGrant(ctx, grant.id));
      const after = await handler(kit.rpcRequest(token, 'tools/list', {}, 'legacy'));
      expect([before.status, after.status]).toStrictEqual([200, 401]);
      expect(after.headers.get('www-authenticate')).toContain('No active Nett grant');
    });
  });
}
