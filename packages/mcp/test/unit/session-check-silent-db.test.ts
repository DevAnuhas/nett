/**
 * The OAuth session check's deadline (D-118) when the database goes silent with the query on the
 * wire: a stalled pooler or a dropped connection, rather than a pool with every connection busy
 * (that case is in test/db/http.test.ts). MCP must still answer 503 with Retry-After within
 * `sessionCheckTimeoutMs`, as docs/ARCHITECTURE.md §8.3 and D-118 say.
 *
 * The stand-in is a fake Postgres that completes startup and then answers nothing, not even a
 * cancel request (packages/server/test/support/silent-postgres.ts, shared with the app API's
 * test). No real database is needed. Synthetic ids only.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- tests run in Node; a real wait, not a faked clock
import { setTimeout as sleep } from 'node:timers/promises';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { describe, expect, it } from 'vitest';
import { createDb } from '@nett/server/db.ts';
import { createNettMcpHandler } from '../../src/server.ts';
import { silentPostgres } from '../../../server/test/support/silent-postgres.ts';

const RESOURCE = 'https://project.supabase.test/functions/v1/mcp';
const ISSUER = 'https://project.supabase.test/auth/v1';
/** The session check's deadline here, and how late its 503 may be. */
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

describe('the MCP session check when the database goes silent mid-query (D-118)', () => {
  it('answers 503 with Retry-After within its deadline, as when every pool connection is busy', async () => {
    const silent = await silentPostgres();
    const sql = createDb(silent.url, { max: 2 });
    const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
    const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'ES256', use: 'sig' };
    const reported: Error[] = [];
    const handler = createNettMcpHandler({
      sql,
      resourceUrl: RESOURCE,
      authorizationServer: ISSUER,
      oauth: { issuer: ISSUER, audience: 'authenticated', jwks: createLocalJWKSet({ keys: [jwk] }) },
      appUrl: 'https://nett.example.test',
      sessionCheckTimeoutMs: DEADLINE_MS,
      onSessionCheckError: (error) => {
        reported.push(error);
      },
    });
    const token = await new SignJWT({
      role: 'authenticated',
      sub: crypto.randomUUID(),
      client_id: crypto.randomUUID(),
      session_id: crypto.randomUUID(),
    })
      .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
    const pending = handler(
      new Request(RESOURCE, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      }),
    );
    const stopWaiting = new AbortController();
    try {
      const first = await Promise.race([
        pending.then((res) => [res.status, res.headers.get('retry-after')]),
        stillWaitingAfter(DEADLINE_MS + SLACK_MS, stopWaiting.signal),
      ]);
      expect({
        first,
        queried: silent.received('client_session_is_active'),
        reported: reported.length,
      }).toStrictEqual({
        first: [503, '5'],
        queried: true,
        reported: 1,
      });
    } finally {
      stopWaiting.abort();
      // Ending the pool destroys the stuck connection, so the request settles either way.
      await sql.end({ timeout: 0 });
      await pending.catch(() => null);
      await silent.close();
    }
  });
});
