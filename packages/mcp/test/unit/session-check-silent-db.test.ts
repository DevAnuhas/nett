/**
 * The OAuth session check's deadline (D-118) when the database goes silent with the query on the
 * wire: a stalled pooler or a dropped connection, rather than a pool with every connection busy
 * (that case is in test/db/http.test.ts). MCP must still answer 503 with Retry-After within
 * `sessionCheckTimeoutMs`, as docs/ARCHITECTURE.md §8.3 and D-118 say.
 *
 * The stand-in is a fake Postgres that completes startup and then answers nothing, not even a
 * cancel request. No real database is needed. Synthetic ids only.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- a fake Postgres server needs a raw socket
import { createServer } from 'node:net';
// oxlint-disable-next-line import/no-nodejs-modules -- a fake Postgres server needs a raw socket
import type { Socket } from 'node:net';
// oxlint-disable-next-line import/no-nodejs-modules -- tests run in Node; a real wait, not a faked clock
import { setTimeout as sleep } from 'node:timers/promises';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { describe, expect, it } from 'vitest';
import { createDb } from '@nett/server/db.ts';
import { createNettMcpHandler } from '../../src/server.ts';

const RESOURCE = 'https://project.supabase.test/functions/v1/mcp';
const ISSUER = 'https://project.supabase.test/auth/v1';
/** The session check's deadline here, and how late its 503 may be. */
const DEADLINE_MS = 300;
const SLACK_MS = 2000;
const SSL_REQUEST = 80_877_103;
const CANCEL_REQUEST = 80_877_102;

/** One backend message: type byte, int32 length (itself included), body. */
function backendMessage(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + body.length);
  const view = new DataView(out.buffer);
  out[0] = type.codePointAt(0) ?? 0;
  view.setInt32(1, body.length + 4);
  out.set(body, 5);
  return out;
}

function int32s(...values: number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  for (const [i, value] of values.entries()) view.setInt32(i * 4, value);
  return out;
}

/** Startup done: AuthenticationOk, BackendKeyData, ReadyForQuery (idle). */
function startupAnswer(): Uint8Array {
  const parts = [
    backendMessage('R', int32s(0)),
    backendMessage('K', int32s(4242, 99)),
    backendMessage('Z', new TextEncoder().encode('I')),
  ];
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

interface SilentPostgres {
  url: string;
  /** Whether the session check's query reached the server. */
  queried: () => boolean;
  close: () => Promise<void>;
}

/** A Postgres that lets a client connect, then answers no query and no cancel request. */
async function silentPostgres(): Promise<SilentPostgres> {
  const sockets = new Set<Socket>();
  const seen = { query: false };
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => {
      sockets.delete(socket);
    });
    socket.on('error', () => {
      // A destroyed client socket: nothing to do.
    });
    let started = false;
    let pending = new Uint8Array(0);
    socket.on('data', (chunk: Uint8Array) => {
      if (started) {
        if (new TextDecoder().decode(chunk).includes('client_session_is_active')) seen.query = true;
        return;
      }
      const joined = new Uint8Array(pending.length + chunk.length);
      joined.set(pending);
      joined.set(chunk, pending.length);
      pending = joined;
      if (pending.length < 8) return;
      const view = new DataView(pending.buffer, pending.byteOffset);
      const length = view.getInt32(0);
      if (pending.length < length) return;
      const code = view.getInt32(4);
      pending = pending.slice(length);
      if (code === SSL_REQUEST) {
        socket.write('N');
        return;
      }
      if (code === CANCEL_REQUEST) return; // never answered, as by a stalled server
      started = true;
      socket.write(startupAnswer());
    });
  });
  // oxlint-disable-next-line promise/avoid-new -- node:net's listen takes a callback
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the fake server has no TCP port');
  const { port } = address;
  return {
    url: `postgres://synthetic:synthetic@127.0.0.1:${port}/synthetic`,
    queried: () => seen.query,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      // oxlint-disable-next-line promise/avoid-new -- node:net's close takes a callback
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
}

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
      expect({ first, queried: silent.queried(), reported: reported.length }).toStrictEqual({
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
