/**
 * A fake Postgres that completes startup and then answers nothing: no query, not even a cancel
 * request. It stands in for a database or pooler that goes silent with a query on the wire (a
 * stalled pooler, a dropped connection), which a bare abort signal can't bound in postgres.js: an
 * abort during a query's Parse/Describe round trip only marks the query halted. The session checks
 * race their deadline instead (D-090, D-118). No real database is needed. Tests only, in Node.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- a fake Postgres server needs a raw socket
import { createServer } from 'node:net';
// oxlint-disable-next-line import/no-nodejs-modules -- a fake Postgres server needs a raw socket
import type { Socket } from 'node:net';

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

export interface SilentPostgres {
  /** A connection URL for it (synthetic credentials: any are accepted). */
  url: string;
  /** Whether anything the client sent after startup contained `text` (a query naming a function). */
  received: (text: string) => boolean;
  /** Destroys every client connection and stops listening. */
  close: () => Promise<void>;
}

/** A Postgres that lets a client connect, then answers no query and no cancel request. */
export async function silentPostgres(): Promise<SilentPostgres> {
  const sockets = new Set<Socket>();
  const afterStartup: string[] = [];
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
        afterStartup.push(new TextDecoder().decode(chunk));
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
    // Joined, so a name split across two packets still counts.
    received: (text) => afterStartup.join('').includes(text),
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
