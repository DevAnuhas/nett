/**
 * The production build (src/middleware.ts) run as Vercel runs it, for test/db/production.test.ts:
 * its function served by Node in a process of its own, with an explicit environment, and the
 * requests the tests send it, including the ones fetch cannot send.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- runs the built function in a process of its own
import { spawn } from 'node:child_process';
// oxlint-disable-next-line import/no-nodejs-modules -- runs the built function in a process of its own
import type { ChildProcess } from 'node:child_process';
// oxlint-disable-next-line import/no-nodejs-modules -- runs the built function in a process of its own
import { on, once } from 'node:events';
// oxlint-disable-next-line import/no-nodejs-modules -- sends what fetch refuses to: a GET with a body, an empty chunked body
import { IncomingMessage, request as httpRequest } from 'node:http';
// oxlint-disable-next-line import/no-nodejs-modules -- runs the built function in a process of its own
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { TEST_DATABASE_URL } from '../../../packages/server/test/db/helpers.ts';
import { APP_DIR, builtFunction } from './built-app.ts';

export const MCP_URL = 'https://mcp.nettsavings.test/mcp';
export const SUPABASE_URL = 'https://project.supabase.test';

/** Serves the function named by argv[1] on a free port and prints the port. */
const RUNNER = `
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
const { default: listener } = await import(pathToFileURL(process.argv[1]).href);
const server = createServer(listener);
server.listen(0, '127.0.0.1', () => process.stdout.write('listening ' + server.address().port + '\\n'));
`;

export interface Running {
  child: ChildProcess;
  origin: string;
  /** Everything the process wrote to stdout and stderr so far. */
  output: () => string;
}

/** The port the runner prints once it listens; gives up after 15 s. */
async function listeningPort(child: ChildProcess, chunks: string[]): Promise<string> {
  if (child.stdout === null) throw new TypeError('the function has no stdout');
  for await (const [chunk] of on(child.stdout, 'data', { signal: AbortSignal.timeout(15_000) })) {
    chunks.push(String(chunk));
    const port = /listening (?<port>\d+)/u.exec(chunks.join(''))?.groups?.port;
    if (port !== undefined) return port;
  }
  throw new Error('the function closed its output before listening');
}

/** Starts the function with its environment, plus `extra` (e.g. NETT_BILLING_ENFORCE). */
export async function start(extra: Record<string, string> = {}): Promise<Running> {
  const fn = builtFunction(APP_DIR);
  const child = spawn(process.execPath, ['--input-type=module', '-e', RUNNER, fileURLToPath(fn)], {
    cwd: fileURLToPath(new URL('./', fn)),
    // Only these: nothing from the test's own environment, and xmcp's dotenv pointed at nothing, as
    // the app's scripts start it, so no .env is read.
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'production',
      DOTENV_CONFIG_PATH: '/dev/null',
      DOTENV_CONFIG_QUIET: 'true',
      NETT_DB_URL: TEST_DATABASE_URL,
      SUPABASE_URL,
      NETT_APP_URL: 'https://app.nettsavings.test',
      NETT_MCP_URL: MCP_URL,
      ...extra,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const chunks: string[] = [];
  child.stderr?.on('data', (chunk: Buffer) => {
    chunks.push(chunk.toString('utf8'));
  });
  let port: string;
  try {
    port = await listeningPort(child, chunks);
  } catch (error) {
    child.kill('SIGKILL');
    throw new Error(`the function did not start:\n${chunks.join('')}`, { cause: error });
  }
  child.stdout?.on('data', (chunk: Buffer) => {
    chunks.push(chunk.toString('utf8'));
  });
  return { child, origin: `http://127.0.0.1:${port}`, output: () => chunks.join('') };
}

/** Stops the function, if it started and is still running (not exited, nor ended by a signal). */
export async function stop(running: Running | undefined): Promise<void> {
  if (running === undefined || running.child.exitCode !== null || running.child.signalCode !== null) return;
  running.child.kill('SIGTERM');
  await once(running.child, 'exit');
}

export interface Sent {
  token?: string;
  body: BodyInit;
  /** Headers besides the MCP ones, e.g. a body's encoding or charset. */
  headers?: Record<string, string>;
}

export async function post(origin: string, path: string, init: Sent): Promise<Response> {
  const request: RequestInit & { duplex: 'half' } = {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
      ...(init.token === undefined ? {} : { authorization: `Bearer ${init.token}` }),
      ...init.headers,
    },
    body: init.body,
    // A streamed body is sent as it is read, with no declared length.
    duplex: 'half',
  };
  return fetch(`${origin}${path}`, request);
}

/**
 * A request fetch cannot send, written with Node's client: a GET with a JSON body, or a POST whose
 * body is sent in chunks with none in them (fetch declares a length of 0 for an empty stream).
 */
export async function rawSend(
  origin: string,
  method: 'GET' | 'POST',
  headers: Record<string, string>,
  body: string,
): Promise<{ status: number; text: string }> {
  const sent = httpRequest(`${origin}/mcp`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
  });
  sent.end(body);
  const emitted: unknown[] = await once(sent, 'response');
  const [res] = emitted;
  if (!(res instanceof IncomingMessage)) throw new TypeError('no response');
  res.setEncoding('utf8');
  let text = '';
  for await (const chunk of res) text += String(chunk);
  return { status: res.statusCode ?? 0, text };
}

export async function getWithBody(origin: string, body: string): Promise<{ status: number; text: string }> {
  return rawSend(origin, 'GET', { 'content-length': String(Buffer.byteLength(body)) }, body);
}

export function toolCall(name: string, args: unknown): string {
  return JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
}

const toolAnswer = z.object({
  result: z.object({ content: z.array(z.object({ text: z.string() })) }),
});

/** The tool result's text in an SSE or JSON answer. */
export async function resultText(res: Response): Promise<string> {
  const text = await res.text();
  const data =
    text
      .split('\n')
      .find((line) => line.startsWith('data: '))
      ?.slice(6) ?? text;
  const { result } = toolAnswer.parse(JSON.parse(data));
  return result.content.map((c) => c.text).join('');
}

/** `text` compressed with gzip, as a client may send a body. */
export async function gzipped(text: string): Promise<ArrayBuffer> {
  return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
}

/** `size` bytes sent in chunks with no declared length, as a client streaming an upload. */
export function chunkedBody(size: number): ReadableStream<Uint8Array> {
  const chunk = new TextEncoder().encode('x'.repeat(64 * 1024));
  let sent = 0;
  return new ReadableStream({
    pull(controller) {
      if (sent >= size) {
        controller.close();
        return;
      }
      controller.enqueue(chunk.subarray(0, Math.min(chunk.byteLength, size - sent)));
      sent += chunk.byteLength;
    },
  });
}

/** The JSON-RPC error code in an answer's text. */
export function errorCode(text: string): number {
  return z.object({ error: z.object({ code: z.number() }) }).parse(JSON.parse(text)).error.code;
}
