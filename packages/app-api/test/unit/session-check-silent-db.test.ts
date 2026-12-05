/**
 * The app API's session check deadline (D-090) when the database goes silent with the query on the
 * wire: a stalled pooler or a dropped connection, rather than a pool with every connection busy
 * (that case is in test/db/session-every-route.test.ts). The answer must still be unknown (the
 * handler's 503 with Retry-After) within the deadline: never a request held until the runtime
 * kills it, never active, never signed out.
 *
 * The stand-in is a fake Postgres that completes startup and then answers nothing, not even a
 * cancel request (packages/server/test/support/silent-postgres.ts, shared with MCP's test). No real
 * database is needed. Synthetic ids only.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- tests run in Node; a real wait, not a faked clock
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { createDb } from '@nett/server/db.ts';
import { checkSession } from '../../src/session.ts';
import { silentPostgres } from '../../../server/test/support/silent-postgres.ts';

/** The session check's deadline here, and how late its answer may be. */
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

describe('the app API session check when the database goes silent mid-query (D-090)', () => {
  it('is unknown within its deadline, as when every pool connection is busy', async () => {
    const silent = await silentPostgres();
    const sql = createDb(silent.url, { max: 2 });
    const token = { userId: crypto.randomUUID(), sessionId: crypto.randomUUID() };
    const pending = checkSession(sql, token, { timeoutMs: DEADLINE_MS });
    const stopWaiting = new AbortController();
    try {
      const first = await Promise.race([
        pending.then((liveness) => liveness.kind),
        stillWaitingAfter(DEADLINE_MS + SLACK_MS, stopWaiting.signal),
      ]);
      expect({ first, queried: silent.received('sign_in_session_is_active') }).toStrictEqual({
        first: 'unknown',
        queried: true,
      });
    } finally {
      stopWaiting.abort();
      // Ending the pool destroys the stuck connection, so the check settles either way.
      await sql.end({ timeout: 0 });
      await pending.catch(() => null);
      await silent.close();
    }
  });
});
