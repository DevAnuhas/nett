/**
 * The production build (src/middleware.ts, its handler built from the environment) run as Vercel
 * runs it: its function served by Node in a process of its own, against the test database. Three
 * things the parity suite cannot show: the smoke run of docs/mcp-server.md §4 against the wiring
 * from the environment, what this host answers outside the MCP endpoint, and that nothing a client
 * sends (a body, a token) ever reaches the process's output.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- runs the built function in a process of its own
import { spawn } from 'node:child_process';
// oxlint-disable-next-line import/no-nodejs-modules -- runs the built function in a process of its own
import type { ChildProcess } from 'node:child_process';
// oxlint-disable-next-line import/no-nodejs-modules -- runs the built function in a process of its own
import { on, once } from 'node:events';
// oxlint-disable-next-line import/no-nodejs-modules -- sends a GET with a body, which fetch refuses to
import { IncomingMessage, request as httpRequest } from 'node:http';
// oxlint-disable-next-line import/no-nodejs-modules -- runs the built function in a process of its own
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CORS, MAX_REQUEST_BYTES } from '@nett/mcp';
import { createAgentToken } from '@nett/server/access.ts';
import {
  TEST_DATABASE_URL,
  asUser,
  createTestUser,
  deleteTestUsers,
  testSql,
} from '../../../../packages/server/test/db/helpers.ts';
import type { TestUser } from '../../../../packages/server/test/db/helpers.ts';
import { APP_DIR, builtFunction } from '../built-app.ts';

const MCP_URL = 'https://mcp.nettsavings.test/mcp';
const SUPABASE_URL = 'https://project.supabase.test';

/** Serves the function named by argv[1] on a free port and prints the port. */
const RUNNER = `
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
const { default: listener } = await import(pathToFileURL(process.argv[1]).href);
const server = createServer(listener);
server.listen(0, '127.0.0.1', () => process.stdout.write('listening ' + server.address().port + '\\n'));
`;

interface Running {
  child: ChildProcess;
  origin: string;
  /** Everything the process wrote to stdout and stderr so far. */
  output: () => string;
}

async function start(): Promise<Running> {
  const fn = builtFunction(APP_DIR);
  const child = spawn(process.execPath, ['--input-type=module', '-e', RUNNER, fileURLToPath(fn)], {
    cwd: fileURLToPath(new URL('./', fn)),
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'production',
      NETT_DB_URL: TEST_DATABASE_URL,
      SUPABASE_URL,
      NETT_APP_URL: 'https://app.nettsavings.test',
      NETT_MCP_URL: MCP_URL,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const chunks: string[] = [];
  child.stderr?.on('data', (chunk: Buffer) => {
    chunks.push(chunk.toString('utf8'));
  });
  if (child.stdout === null) throw new TypeError('the function has no stdout');
  let port: string | undefined;
  for await (const [chunk] of on(child.stdout, 'data', { signal: AbortSignal.timeout(15_000) })) {
    chunks.push(String(chunk));
    port = /listening (?<port>\d+)/u.exec(chunks.join(''))?.groups?.port;
    if (port !== undefined) break;
  }
  child.stdout.on('data', (chunk: Buffer) => {
    chunks.push(chunk.toString('utf8'));
  });
  if (port === undefined) throw new Error(`the function did not start:\n${chunks.join('')}`);
  return { child, origin: `http://127.0.0.1:${port}`, output: () => chunks.join('') };
}

async function stop(running: Running): Promise<void> {
  if (running.child.exitCode !== null) return;
  running.child.kill('SIGTERM');
  await once(running.child, 'exit');
}

interface Sent {
  token?: string;
  body: BodyInit;
  /** Headers besides the MCP ones, e.g. a body's encoding or charset. */
  headers?: Record<string, string>;
}

async function post(origin: string, path: string, init: Sent): Promise<Response> {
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
async function rawSend(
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

async function getWithBody(origin: string, body: string): Promise<{ status: number; text: string }> {
  return rawSend(origin, 'GET', { 'content-length': String(Buffer.byteLength(body)) }, body);
}

function toolCall(name: string, args: unknown): string {
  return JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
}

const toolAnswer = z.object({
  result: z.object({ content: z.array(z.object({ text: z.string() })) }),
});

/** The tool result's text in an SSE or JSON answer. */
async function resultText(res: Response): Promise<string> {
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
async function gzipped(text: string): Promise<ArrayBuffer> {
  return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
}

/** `size` bytes sent in chunks with no declared length, as a client streaming an upload. */
function chunkedBody(size: number): ReadableStream<Uint8Array> {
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

describe('apps/mcp production build', () => {
  let running: Running;
  let user: TestUser;

  beforeAll(async () => {
    running = await start();
    user = await createTestUser('mcp-production');
  });

  /** A read token of its own for each test, so no test sees another's audit rows. */
  async function readToken(): Promise<{ token: string; tokenId: string }> {
    const created = await asUser(user, async (ctx) =>
      createAgentToken(ctx, { name: 'Smoke', scope: 'read' }),
    );
    return { token: created.token, tokenId: created.item.id };
  }

  afterAll(async () => {
    await stop(running);
    await deleteTestUsers(user);
  });

  it('serves its metadata at the three paths, naming the resource and the issuer from its environment', async () => {
    const paths = [
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-protected-resource',
      '/mcp/.well-known/oauth-protected-resource',
    ];
    const documents = await Promise.all(
      paths.map(async (path): Promise<unknown> => {
        const res = await fetch(`${running.origin}${path}`);
        return res.json();
      }),
    );
    expect(documents).toStrictEqual(
      paths.map(() => ({
        resource: MCP_URL,
        authorization_servers: [`${SUPABASE_URL}/auth/v1`],
        bearer_methods_supported: ['header'],
        resource_name: 'Nett',
        resource_documentation: 'https://app.nettsavings.test',
      })),
    );
  });

  it('passes the smoke run: a read tool with a read token, a write tool refused for it, a bad token', async () => {
    const { token, tokenId } = await readToken();
    const read = await post(running.origin, '/mcp', { token, body: toolCall('get_balances', {}) });
    const write = await post(running.origin, '/mcp', {
      token,
      body: toolCall('record_cash_count', { countedMinor: 100 }),
    });
    const bad = await post(running.origin, '/mcp', {
      token: 'nett_pat_not-a-token',
      body: toolCall('get_balances', {}),
    });
    const readText = await resultText(read);
    const writeText = await resultText(write);
    expect({
      read: [read.status, readText.includes('"accounts"')],
      write: [write.status, writeText.startsWith('Error (permission_denied)')],
      bad: [bad.status, String(bad.headers.get('www-authenticate')).includes('error="invalid_token"')],
    }).toStrictEqual({ read: [200, true], write: [200, true], bad: [401, true] });
    const rows = await testSql()<{ action: string; outcome: string }[]>`
      select action, outcome from nett.audit_log where owner_id = ${user.userId} and actor_id = ${tokenId} order by id`;
    expect(rows.map((r) => `${r.action}:${r.outcome}`)).toStrictEqual([
      'mcp.get_balances:ok',
      'mcp.record_cash_count:denied',
    ]);
  });

  it("answers 404 everywhere outside the endpoint and its metadata, so xmcp's own MCP route is never reached", async () => {
    const { token } = await readToken();
    const answers = await Promise.all(
      ['/MCP', '/Mcp/', '/mcpx', '/api', '/.well-known/oauth-protected-resource/other'].map(async (path) => {
        const res = await post(running.origin, path, { token, body: toolCall('get_balances', {}) });
        return {
          path,
          status: res.status,
          exposed: res.headers.get('access-control-expose-headers'),
          body: (await res.json()) as unknown,
        };
      }),
    );
    expect(answers).toStrictEqual(
      answers.map(({ path }) => ({
        path,
        status: 404,
        exposed: CORS['access-control-expose-headers'],
        body: { error: 'not_found', error_description: 'Nett serves MCP at /mcp.' },
      })),
    );
  });

  it('reads an empty body sent in chunks as {}, the one empty body it cannot tell apart (D-168)', async () => {
    const { token } = await readToken();
    const mcp = { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' };
    const [declared, chunked] = await Promise.all([
      rawSend(running.origin, 'POST', { ...mcp, 'content-length': '0' }, ''),
      rawSend(running.origin, 'POST', { ...mcp, 'transfer-encoding': 'chunked' }, ''),
    ]);
    const codes = [declared, chunked].map(
      ({ text }) => z.object({ error: z.object({ code: z.number() }) }).parse(JSON.parse(text)).error.code,
    );
    // Declared empty: today's parse error. Chunked empty: {} after Express, not a JSON-RPC message.
    expect(codes).toStrictEqual([-32_700, -32_600]);
  });

  it('refuses an upload over the ceiling sent without a declared length, as one with a length', async () => {
    const { token } = await readToken();
    const res = await post(running.origin, '/mcp', { token, body: chunkedBody(MAX_REQUEST_BYTES + 1) });
    expect({ status: res.status, body: (await res.json()) as unknown }).toStrictEqual({
      status: 413,
      body: {
        jsonrpc: '2.0',
        error: {
          code: -32_000,
          message: `Payload Too Large: Request body must not exceed ${MAX_REQUEST_BYTES} bytes`,
        },
        id: null,
      },
    });
  });

  it('reads a compressed body, and refuses an encoding or a charset it cannot read in JSON with CORS', async () => {
    const { token } = await readToken();
    const compressed = await post(running.origin, '/mcp', {
      token,
      body: await gzipped(toolCall('get_balances', {})),
      headers: { 'content-encoding': 'gzip' },
    });
    const unreadable: Record<string, string>[] = [
      { 'content-encoding': 'compress' },
      { 'content-type': 'application/json; charset=latin1' },
    ];
    const refusals = await Promise.all(
      unreadable.map(async (headers) => {
        const res = await post(running.origin, '/mcp', {
          token,
          body: toolCall('get_balances', {}),
          headers,
        });
        return {
          status: res.status,
          exposed: res.headers.get('access-control-expose-headers'),
          body: (await res.json()) as unknown,
        };
      }),
    );
    const compressedText = await resultText(compressed);
    expect({
      compressed: [compressed.status, compressedText.includes('"accounts"')],
      refusals,
    }).toStrictEqual({
      compressed: [200, true],
      refusals: refusals.map(() => ({
        status: 415,
        exposed: CORS['access-control-expose-headers'],
        body: { error: 'invalid_request', error_description: 'Nett could not read the request body.' },
      })),
    });
  });

  it('answers a GET whose body Express refused as any GET without a token: the challenge, nothing logged', async () => {
    const marker = `get-probe-${crypto.randomUUID()}`;
    const answers = await Promise.all([
      getWithBody(running.origin, `{"${marker}":`),
      getWithBody(running.origin, `{"pad":"${marker}${'x'.repeat(MAX_REQUEST_BYTES)}"}`),
    ]);
    expect({
      answers: answers.map((a) => [a.status, a.text.includes('Authentication required.')]),
      marker: running.output().includes(marker),
    }).toStrictEqual({
      answers: [
        [401, true],
        [401, true],
      ],
      marker: false,
    });
  });

  it('never writes a request body or a token to its output', async () => {
    const { token } = await readToken();
    const marker = `log-probe-${crypto.randomUUID()}`;
    const sent = [
      post(running.origin, '/mcp', { body: `{"${marker}":` }),
      post(running.origin, '/mcp', { token, body: `{"${marker}":` }),
      post(running.origin, '/mcp', { token, body: `{"pad":"${marker}${'x'.repeat(MAX_REQUEST_BYTES)}"}` }),
      post(running.origin, '/mcp', { token, body: chunkedBody(MAX_REQUEST_BYTES + 1) }),
      post(running.origin, '/mcp', {
        token,
        body: toolCall('list_transactions', { search: marker.repeat(3) }),
      }),
      post(running.origin, '/mcp', { token, body: toolCall('list_memory', { ignored: marker }) }),
      post(running.origin, '/mcp', { token: `nett_pat_${marker}`, body: toolCall('get_balances', {}) }),
      post(running.origin, `/elsewhere/${marker}`, { token, body: `{"${marker}":` }),
    ];
    const statuses = await Promise.all(
      sent.map(async (pending) =>
        pending.then(async (res) => {
          await res.arrayBuffer();
          return res.status;
        }),
      ),
    );
    // The output is captured: the runner's own line is in it.
    expect({
      statuses,
      captured: running.output().includes('listening'),
      marker: running.output().includes(marker),
      token: running.output().includes(token),
    }).toStrictEqual({
      statuses: [401, 400, 413, 413, 200, 200, 401, 404],
      captured: true,
      marker: false,
      token: false,
    });
  });
});
