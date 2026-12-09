/**
 * Parity: an OAuth client's token stops working once its session ends (D-118), as the app's does
 * (D-090), the preview limit and usage recording at the HTTP boundary, and the 503 with Retry-After
 * (never a 401) when the session check or the Auth key set cannot answer. PATs have no session.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- tests run in Node; a real wait, not a faked clock
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { JWTPayload } from 'jose';
import { createAgentToken, upsertOAuthGrant } from '@nett/server/access.ts';
import { createDb } from '@nett/server/db.ts';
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
import type { McpHost } from './host.ts';
import { ENDED, endedShape, hostKit, jwt, setupKeys } from './kit.ts';
import type { Keys } from './kit.ts';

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

/** Whether the grant `owner` gave the client has been used: usage is recorded only for real calls. */
async function grantLastUsed(owner: TestUser, clientId: string): Promise<{ used: boolean }[]> {
  return [
    ...(await testSql()<{ used: boolean }[]>`
    select last_used_at is not null as used from nett.oauth_grants
    where owner_id = ${owner.userId} and client_id = ${clientId}`),
  ];
}

export function describeSessionParity(host: McpHost): void {
  const kit = hostKit(host);

  describe(`the MCP endpoint on ${host.name} and an OAuth client's session (D-118)`, () => {
    let keys: Keys;
    const users: TestUser[] = [];
    const clients: string[] = [];

    beforeAll(async () => {
      keys = await setupKeys(host);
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
      await asUser(who, async (ctx) =>
        upsertOAuthGrant(ctx, { clientId, clientName: 'Sample Agent', scope }),
      );
      const token = await jwt(keys.privateKey, {
        sub: who.userId,
        client_id: clientId,
        session_id: sessionId,
      });
      return { clientId, sessionId, token };
    }

    it('refuses an OAuth token at once when the person signs out everywhere, while their PAT still works', async () => {
      const handler = host.handler(keys.options);
      const owner = await person('mcp-session-signout');
      const app = await connected(owner);
      const { token: pat } = await asUser(owner, async (ctx) =>
        createAgentToken(ctx, { name: 'Still here', scope: 'read' }),
      );
      const before = await Promise.all([kit.statusOf(handler, app.token), kit.statusOf(handler, pat)]);
      await endAllSessions(owner);
      const oauthAfter = endedShape(await kit.refusalOf(handler, app.token));
      const patAfter = await kit.statusOf(handler, pat);
      expect({ before, oauthAfter, patAfter }).toStrictEqual({
        before: [200, 200],
        oauthAfter: ENDED,
        patAfter: 200,
      });
    });

    it('refuses every token of a deleted account (its sessions go with it)', async () => {
      const handler = host.handler(keys.options);
      const owner = await person('mcp-session-deleted');
      const app = await connected(owner);
      const before = await kit.statusOf(handler, app.token);
      await deleteTestUsers(owner);
      expect([before, endedShape(await kit.refusalOf(handler, app.token))]).toStrictEqual([200, ENDED]);
    });

    it('refuses a token whose session is not its user’s live grant session for its client', async () => {
      const handler = host.handler(keys.options);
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
              endedShape(await kit.refusalOf(handler, await jwt(keys.privateKey, claims))),
            ],
          ),
        ),
      );
      expect(answers).toStrictEqual(Object.fromEntries(Object.keys(cases).map((name) => [name, ENDED])));
      // The control: the same client's own live session passes.
      await expect(kit.statusOf(handler, app.token)).resolves.toBe(200);
    });

    it('refuses an ended session before the grant: the grant is never marked as used', async () => {
      const handler = host.handler(keys.options);
      const owner = await person('mcp-session-order');
      const app = await connected(owner);
      await endAllSessions(owner);
      const refused = endedShape(await kit.refusalOf(handler, app.token));
      expect({ refused, grants: await grantLastUsed(owner, app.clientId) }).toStrictEqual({
        refused: ENDED,
        grants: [{ used: false }],
      });
    });

    it('refuses an oversized feed preview without touching the live OAuth grant', async () => {
      const handler = host.handler(keys.options);
      const owner = await person('mcp-feed-preview-limit');
      const app = await connected(owner, 'read_write');
      const response = await handler(
        kit.rpcRequest(
          app.token,
          'tools/call',
          { name: 'preview_bank_feed', arguments: { padding: 'x'.repeat(96 * 1024) } },
          'legacy',
        ),
      );
      await expect(response.text()).resolves.toContain('96 KiB');
      await expect(grantLastUsed(owner, app.clientId)).resolves.toMatchObject([{ used: false }]);
    });

    it('refuses malformed preview input inside a legacy array without using the OAuth grant', async () => {
      const handler = host.handler(keys.options);
      const owner = await person('mcp-feed-legacy-preview');
      const app = await connected(owner, 'read_write');
      const response = await handler(
        kit.legacyToolBatch(app.token, [{ name: 'preview_bank_feed', arguments: {} }]),
      );
      await expect(response.text()).resolves.toContain('invalid input.');
      await expect(grantLastUsed(owner, app.clientId)).resolves.toMatchObject([{ used: false }]);
    });

    it('records credential usage for an ordinary tool batched with a preview', async () => {
      const handler = host.handler(keys.options);
      const owner = await person('mcp-feed-mixed-preview');
      const app = await connected(owner, 'read_write');
      const response = await handler(
        kit.legacyToolBatch(app.token, [
          { name: 'preview_bank_feed', arguments: {} },
          { name: 'get_balances', arguments: {} },
        ]),
      );
      expect(response.status).toBe(200);
      await expect(response.text()).resolves.toContain('accounts');
      await expect(grantLastUsed(owner, app.clientId)).resolves.toMatchObject([{ used: true }]);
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
      const handler = host.handler({ ...keys.options, oauth: { ...oauth, jwks } });
      const response = await handler(
        kit.legacyToolBatch(app.token, [
          { name: 'preview_bank_feed', arguments: { padding: 'x'.repeat(100 * 1024) } },
          { name: 'get_balances', arguments: {} },
        ]),
      );
      expect([response.status, jwks.mock.calls.length]).toStrictEqual([401, 2]);
      await expect(grantLastUsed(owner, app.clientId)).resolves.toMatchObject([{ used: false }]);
    });

    it('preserves the HTTP retry response when auth becomes unavailable for a large import', async () => {
      const owner = await person('mcp-large-import-auth');
      const app = await connected(owner, 'read_write');
      const { oauth } = keys.options;
      const jwks = vi
        .fn<typeof oauth.jwks>(oauth.jwks)
        .mockImplementationOnce(oauth.jwks)
        .mockRejectedValueOnce(new TypeError('Synthetic key-set outage'));
      const handler = host.handler({ ...keys.options, oauth: { ...oauth, jwks } });
      const response = await handler(
        kit.rpcRequest(
          app.token,
          'tools/call',
          { name: 'import_statement', arguments: { fileBase64: 'a'.repeat(100 * 1024) } },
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
        const handler = host.handler({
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
        const refusal = await kit.refusalOf(handler, token);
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

    it('answers 503 within its deadline when every pool connection is busy, instead of waiting for one', async () => {
      const owner = await person('mcp-session-saturated');
      const app = await connected(owner);
      // The production pool has two connections; here one, held by another request's work.
      const sql = createDb(TEST_DATABASE_URL, { max: 1 });
      const busy = await sql.reserve();
      const reported: Error[] = [];
      const handler = host.handler({
        ...keys.options,
        sql,
        sessionCheckTimeoutMs: DEADLINE_MS,
        onSessionCheckError: (error) => {
          reported.push(error);
        },
      });
      const pending = kit.refusalOf(handler, app.token);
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
}
