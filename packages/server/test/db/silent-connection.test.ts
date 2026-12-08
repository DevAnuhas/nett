/**
 * A pooled connection that goes silent (a pooler that stops answering, a network that drops) left a
 * query waiting for as long as TCP takes to notice: many minutes, and Vercel ends the request at
 * 300 s. With `queryTimeoutMs` the client gives up: the query rejects with QUERY_TIMEOUT once its
 * time and postgres.js's cancel wait have passed, and the pool connects again. The web app sets it on
 * its read pool only (D-061): a read-only transaction has no unknown outcome when it is cut short,
 * a write's COMMIT would.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- tests run in Node; a TCP proxy has no web API
import { createServer, connect } from 'node:net';
// oxlint-disable-next-line import/no-nodejs-modules -- the proxy's socket type
import type { Socket } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withUser } from '../../src/db.ts';
import { TEST_DATABASE_URL, createTestUser, deleteTestUsers } from './helpers.ts';
import type { TestUser } from './helpers.ts';

/** A TCP proxy to the test database that can stop passing bytes either way, like a quiet pooler. */
async function quietableProxy(): Promise<{ url: string; goQuiet: () => void; close: () => void }> {
  const target = new URL(TEST_DATABASE_URL);
  const sockets = new Set<Socket>();
  const state = { quiet: false };
  const server = createServer((client) => {
    const upstream = connect(Number(target.port), target.hostname);
    sockets.add(client).add(upstream);
    client.on('data', (chunk) => {
      if (!state.quiet) upstream.write(chunk);
    });
    upstream.on('data', (chunk) => {
      if (!state.quiet) client.write(chunk);
    });
    const end = () => {
      client.destroy();
      upstream.destroy();
    };
    for (const socket of [client, upstream]) {
      socket.on('close', end);
      socket.on('error', end);
    }
  });
  // oxlint-disable-next-line promise/avoid-new -- node:net reports listening through a callback
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('proxy has no port');
  const url = new URL(TEST_DATABASE_URL);
  url.hostname = '127.0.0.1';
  url.port = String(address.port);
  return {
    url: url.toString(),
    goQuiet: () => {
      state.quiet = true;
    },
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}

/** The postgres.js code `work` was rejected with ('no error' when it was not). */
async function failureCode(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'no error';
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error) return String(error.code);
    return String(error);
  }
}

describe('queryTimeoutMs', () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser('silent-connection');
  });

  afterAll(async () => {
    await deleteTestUsers(user);
  });

  it('gives up on a read whose connection goes silent instead of waiting for TCP', async () => {
    const proxy = await quietableProxy();
    const sql = createDb(proxy.url, { max: 1, queryTimeoutMs: 500 });
    const actor = { type: 'web' as const, userId: user.userId };
    const read = async () =>
      withUser(
        sql,
        actor,
        async ({ tx }) => {
          const rows = await tx<{ one: number }[]>`select 1 as one`;
          return rows.map((row) => row.one);
        },
        { readOnly: true },
      );
    try {
      await expect(read()).resolves.toStrictEqual([1]);
      proxy.goQuiet();
      const started = performance.now();
      const code = await failureCode(read());
      // 0.5 s for the query, then up to postgres.js's 5 s cancel wait: the cancel cannot get through.
      expect({ code, inTime: performance.now() - started < 10_000 }).toStrictEqual({
        code: 'QUERY_TIMEOUT',
        inTime: true,
      });
    } finally {
      await sql.end({ timeout: 0 });
      proxy.close();
    }
  });

  it('sets no client limit unless asked, so the write pool leaves its statements to the server', async () => {
    const sql = createDb(TEST_DATABASE_URL, { max: 1 });
    try {
      // A COMMIT cut short by the client has an unknown outcome; statement_timeout bounds writes.
      const [row] = await sql<{ slept: string }[]>`select pg_sleep(1)::text as slept`;
      expect(row?.slept).toBe('');
    } finally {
      await sql.end({ timeout: 5 });
    }
  });
});
