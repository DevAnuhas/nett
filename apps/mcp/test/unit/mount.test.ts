/** The paths apps/mcp hands to createNettMcpHandler (src/mount.ts); every other path is a 404. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { declaresNoBody, isMountedPath, nettMcpMiddleware } from '../../src/mount.ts';
import type { WebHandler } from '../../src/mount.ts';
import { close, serve } from '../built-app.ts';

function neverNext(): never {
  throw new Error('the mount never calls next');
}

/**
 * One GET to `path` through the mount alone, as xmcp's Express server calls it, answered; the
 * server is closed after. The mount's own promise is awaited too, so a rejection fails the test.
 */
async function answerOnce(handler: WebHandler, path: string): Promise<{ status: number; body: unknown }> {
  const [mount] = nettMcpMiddleware(handler);
  const mounted: Promise<void>[] = [];
  const { server, origin } = await serve((req, res) => {
    mounted.push(mount(req, res, neverNext));
  });
  try {
    const res = await fetch(`${origin}${path}`);
    const answer = { status: res.status, body: (await res.json()) as unknown };
    await Promise.all(mounted);
    return answer;
  } finally {
    await close(server);
  }
}

describe('isMountedPath', () => {
  it.each([
    '/mcp',
    '/mcp/',
    '/mcp/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/mcp',
  ])('mounts %s', (path) => {
    expect(isMountedPath(path)).toBe(true);
  });

  it.each([
    '/',
    '/MCP',
    '/Mcp/',
    '/mcpx',
    '//mcp',
    '/api/mcp',
    '/.well-known/oauth-protected-resource/',
    '/.well-known/oauth-protected-resource/other',
    '/.well-known/oauth-protected-resource/mcp/',
    '/.well-known/oauth-authorization-server',
  ])('leaves %s to the 404', (path) => {
    expect(isMountedPath(path)).toBe(false);
  });
});

describe('declaresNoBody', () => {
  it('reads any run of zeros as a declared empty body, and nothing else', () => {
    expect(
      [undefined, '', '0', '00', '000', '1', '10', '01', ' 0'].map((length) => declaresNoBody(length)),
    ).toStrictEqual([false, false, true, true, true, false, false, false, false]);
  });
});

describe('nettMcpMiddleware', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('answers 500 when the handler throws, and logs only the error name, never its message', async () => {
    const SECRET = 'synthetic-token-in-a-message-0000';
    const logged = vi.spyOn(console, 'error').mockReturnValue();
    const answer = await answerOnce(async () => {
      throw new TypeError(`the handler broke on ${SECRET}`);
    }, '/mcp');
    expect({ answer, logged: logged.mock.calls }).toStrictEqual({
      answer: {
        status: 500,
        body: { error: 'internal', error_description: 'Something went wrong in Nett. Try again later.' },
      },
      logged: [['mcp request failed', 'TypeError']],
    });
  });

  it('answers 404 outside the endpoint without calling the handler', async () => {
    const handler = vi.fn<WebHandler>(async () => new Response('never'));
    const answer = await answerOnce(handler, '/elsewhere');
    expect({ status: answer.status, called: handler.mock.calls.length }).toStrictEqual({
      status: 404,
      called: 0,
    });
  });
});
