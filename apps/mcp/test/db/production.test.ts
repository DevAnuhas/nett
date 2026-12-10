/**
 * The production build (src/middleware.ts, its handler built from the environment) run as Vercel
 * runs it: its function served by Node in a process of its own, against the test database. Three
 * things the parity suite cannot show: the smoke run of docs/mcp-server.md §4 against the wiring
 * from the environment, what this host answers outside the MCP endpoint, and that nothing a client
 * sends (a body, a token) ever reaches the process's output.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CORS, MAX_REQUEST_BYTES } from '@nett/mcp';
import { createAgentToken } from '@nett/server/access.ts';
import {
  asUser,
  createTestUser,
  deleteTestUsers,
  testSql,
} from '../../../../packages/server/test/db/helpers.ts';
import type { TestUser } from '../../../../packages/server/test/db/helpers.ts';
import { HOME_PAGE } from '../../xmcp.config.ts';
import {
  MCP_URL,
  SUPABASE_URL,
  chunkedBody,
  errorCode,
  getWithBody,
  gzipped,
  post,
  rawSend,
  resultText,
  start,
  stop,
  toolCall,
} from '../production-app.ts';
import type { Running } from '../production-app.ts';

describe('apps/mcp production build', () => {
  let started: Running | undefined;

  /** The running function: every test runs after beforeAll started it. */
  function app(): Running {
    if (started === undefined) throw new Error('the function did not start');
    return started;
  }
  let user: TestUser;

  beforeAll(async () => {
    started = await start();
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
    await stop(started);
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
        const res = await fetch(`${app().origin}${path}`);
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
    const read = await post(app().origin, '/mcp', { token, body: toolCall('get_balances', {}) });
    const write = await post(app().origin, '/mcp', {
      token,
      body: toolCall('record_cash_count', { countedMinor: 100 }),
    });
    const bad = await post(app().origin, '/mcp', {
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

  it("answers what xmcp serves itself: the plain home page, and preflights with its two headers besides Nett's", async () => {
    const [home, preflight] = await Promise.all([
      fetch(`${app().origin}/`),
      fetch(`${app().origin}/mcp`, {
        method: 'OPTIONS',
        headers: { origin: 'https://agent.example.test', 'access-control-request-method': 'POST' },
      }),
    ]);
    expect({
      home: [home.status, await home.text()],
      preflight: {
        status: preflight.status,
        cors: Object.fromEntries(
          [...preflight.headers].filter(([name]) => name.startsWith('access-control-')),
        ),
        poweredBy: preflight.headers.get('x-powered-by'),
      },
    }).toStrictEqual({
      home: [200, HOME_PAGE],
      preflight: {
        status: 204,
        cors: { ...CORS, 'access-control-allow-credentials': 'false' },
        poweredBy: 'Express',
      },
    });
  });

  it("answers 404 everywhere outside the endpoint and its metadata, so xmcp's own MCP route is never reached", async () => {
    const { token } = await readToken();
    const answers = await Promise.all(
      ['/MCP', '/Mcp/', '/mcpx', '/api', '/.well-known/oauth-protected-resource/other'].map(async (path) => {
        const res = await post(app().origin, path, { token, body: toolCall('get_balances', {}) });
        return {
          path,
          status: res.status,
          exposed: res.headers.get('access-control-expose-headers'),
          // Nett's own answers carry no header Express set first (send() clears them all).
          poweredBy: res.headers.get('x-powered-by'),
          body: (await res.json()) as unknown,
        };
      }),
    );
    expect(answers).toStrictEqual(
      answers.map(({ path }) => ({
        path,
        status: 404,
        exposed: CORS['access-control-expose-headers'],
        poweredBy: null,
        body: { error: 'not_found', error_description: 'Nett serves MCP at /mcp.' },
      })),
    );
  });

  it('reads an empty body sent in chunks as {}, the one empty body it cannot tell apart (D-168)', async () => {
    const { token } = await readToken();
    const mcp = { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' };
    const [declared, zeros, chunked] = await Promise.all([
      rawSend(app().origin, 'POST', { ...mcp, 'content-length': '0' }, ''),
      rawSend(app().origin, 'POST', { ...mcp, 'content-length': '00' }, ''),
      rawSend(app().origin, 'POST', { ...mcp, 'transfer-encoding': 'chunked' }, ''),
    ]);
    const codes = [declared, zeros, chunked].map(({ text }) => errorCode(text));
    // Declared empty (any run of zeros): today's parse error. Chunked empty: {} after Express, not
    // a JSON-RPC message.
    expect(codes).toStrictEqual([-32_700, -32_700, -32_600]);
  });

  it('refuses an upload over the ceiling sent without a declared length, as one with a length', async () => {
    const { token } = await readToken();
    const res = await post(app().origin, '/mcp', { token, body: chunkedBody(MAX_REQUEST_BYTES + 1) });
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
    const compressed = await post(app().origin, '/mcp', {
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
        const res = await post(app().origin, '/mcp', {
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
      getWithBody(app().origin, `{"${marker}":`),
      getWithBody(app().origin, `{"pad":"${marker}${'x'.repeat(MAX_REQUEST_BYTES)}"}`),
    ]);
    expect({
      answers: answers.map((a) => [a.status, a.text.includes('Authentication required.')]),
      marker: app().output().includes(marker),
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
      post(app().origin, '/mcp', { body: `{"${marker}":` }),
      post(app().origin, '/mcp', { token, body: `{"${marker}":` }),
      post(app().origin, '/mcp', { token, body: `{"pad":"${marker}${'x'.repeat(MAX_REQUEST_BYTES)}"}` }),
      post(app().origin, '/mcp', { token, body: chunkedBody(MAX_REQUEST_BYTES + 1) }),
      post(app().origin, '/mcp', {
        token,
        body: toolCall('list_transactions', { search: marker.repeat(3) }),
      }),
      post(app().origin, '/mcp', { token, body: toolCall('list_memory', { ignored: marker }) }),
      post(app().origin, '/mcp', { token: `nett_pat_${marker}`, body: toolCall('get_balances', {}) }),
      post(app().origin, `/elsewhere/${marker}`, { token, body: `{"${marker}":` }),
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
      captured: app().output().includes('listening'),
      marker: app().output().includes(marker),
      token: app().output().includes(token),
    }).toStrictEqual({
      statuses: [401, 400, 413, 413, 200, 200, 401, 404],
      captured: true,
      marker: false,
      token: false,
    });
  });
});

describe('apps/mcp production build with NETT_BILLING_ENFORCE=on', () => {
  let started: Running | undefined;
  let user: TestUser;

  function app(): Running {
    if (started === undefined) throw new Error('the function did not start');
    return started;
  }

  beforeAll(async () => {
    started = await start({ NETT_BILLING_ENFORCE: 'on' });
    user = await createTestUser('mcp-production-billing');
  });

  afterAll(async () => {
    await stop(started);
    await deleteTestUsers(user);
  });

  it('refuses a tool call from a person without a subscription before it runs, and audits the denial', async () => {
    const { token, item } = await asUser(user, async (ctx) =>
      createAgentToken(ctx, { name: 'No subscription', scope: 'read' }),
    );
    const res = await post(app().origin, '/mcp', { token, body: toolCall('get_balances', {}) });
    const text = await resultText(res);
    const rows = await testSql()<{ action: string; outcome: string }[]>`
      select action, outcome from nett.audit_log where owner_id = ${user.userId} and actor_id = ${item.id} order by id`;
    expect({
      status: res.status,
      refused: text.startsWith('Error (subscription_required)'),
      audit: rows.map((r) => `${r.action}:${r.outcome}`),
    }).toStrictEqual({ status: 200, refused: true, audit: ['mcp.get_balances:denied'] });
  });
});
