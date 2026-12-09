/**
 * The xmcp build of this app as a parity host (docs/mcp-server.md §4): test/app built by xmcp for
 * Vercel (test/build-apps.ts builds it before the tests), its function loaded in this process and
 * served on an ephemeral port. Each handler the suite asks for is createNettMcpHandler with that
 * test's options, registered for the build to look up (test/parity-registry.ts); requests go over
 * the socket, through xmcp's Express server and src/mount.ts, as a client's would.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- waits for the server to listen and to close
import { once } from 'node:events';
// oxlint-disable-next-line import/no-nodejs-modules -- the build's function is a Node request listener
import { createServer } from 'node:http';
// oxlint-disable-next-line import/no-nodejs-modules -- the build's function is a Node request listener
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
// oxlint-disable-next-line import/no-nodejs-modules -- names the built function in errors
import { fileURLToPath } from 'node:url';
import { createNettMcpHandler } from '@nett/mcp';
import type { McpHost } from '../../../packages/mcp/test/parity/host.ts';
import config from '../xmcp.config.ts';
import { PARITY_HEADER, parityHandlers } from './parity-registry.ts';

/** Where xmcp writes a Vercel build's one function, under the folder it was built from. */
export function builtFunction(appDir: URL): URL {
  return new URL('.vercel/output/functions/api/index.func/index.js', appDir);
}

export const APP_DIR = new URL('../', import.meta.url);
export const PARITY_APP_DIR = new URL('app/', import.meta.url);

type Listener = (req: IncomingMessage, res: ServerResponse) => void;

function isListener(value: unknown): value is Listener {
  return typeof value === 'function';
}

/** The request listener a Vercel build exports, loaded natively (vitest leaves .vercel/output to Node). */
export async function loadBuiltFunction(appDir: URL): Promise<Listener> {
  const loaded: unknown = await import(builtFunction(appDir).href);
  const listener: unknown =
    typeof loaded === 'object' && loaded !== null ? Reflect.get(loaded, 'default') : null;
  if (!isListener(listener)) {
    throw new TypeError(`${fileURLToPath(builtFunction(appDir))} exports no handler`);
  }
  return listener;
}

/** Serves `listener` on 127.0.0.1 at a free port; resolves with the server and its origin. */
export async function serve(listener: Listener): Promise<{ server: Server; origin: string }> {
  const server = createServer(listener);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') throw new TypeError('the server has no port');
  return { server, origin: `http://127.0.0.1:${address.port}` };
}

export async function close(server: Server): Promise<void> {
  server.close();
  server.closeAllConnections();
  await once(server, 'close');
}

/** The body ceiling xmcp gives Express (xmcp.config.ts). */
function bodySizeLimit(): number {
  const { http } = config;
  if (typeof http !== 'object' || typeof http.bodySizeLimit !== 'number') {
    throw new TypeError('xmcp.config.ts sets no http.bodySizeLimit');
  }
  return http.bodySizeLimit;
}

export interface BuiltApp {
  host: McpHost;
  start: () => Promise<void>;
  stop: () => Promise<void>;
}

/** The parity build as a host. `start` before the suite's first request, `stop` after its last. */
export function builtApp(): BuiltApp {
  let running: { server: Server; origin: string } | null = null;
  const registered: string[] = [];

  async function forward(request: Request, id: string): Promise<Response> {
    if (running === null) throw new Error('the built app is not running: call start() in beforeAll');
    const url = new URL(request.url);
    const headers = new Headers(request.headers);
    headers.set(PARITY_HEADER, id);
    const body =
      request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
    return fetch(`${running.origin}${url.pathname}${url.search}`, {
      method: request.method,
      headers,
      body,
      redirect: 'manual',
    });
  }

  return {
    host: {
      name: 'apps/mcp (its xmcp build)',
      resource: 'https://mcp.nettsavings.test/mcp',
      metadataPaths: [
        '/.well-known/oauth-protected-resource/mcp',
        '/.well-known/oauth-protected-resource',
        '/mcp/.well-known/oauth-protected-resource',
      ],
      handler: (options) => {
        const id = crypto.randomUUID();
        parityHandlers().set(id, createNettMcpHandler(options));
        registered.push(id);
        return async (request) => forward(request, id);
      },
      requestCeilingBytes: bodySizeLimit(),
      previewLimitCounts: 're-serialised JSON',
      // xmcp answers preflight requests itself and always says credentials are not allowed.
      preflightExtras: { 'access-control-allow-credentials': 'false' },
    },
    start: async () => {
      running = await serve(await loadBuiltFunction(PARITY_APP_DIR));
    },
    stop: async () => {
      for (const id of registered.splice(0)) parityHandlers().delete(id);
      if (running !== null) await close(running.server);
      running = null;
    },
  };
}
