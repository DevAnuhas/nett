/**
 * The xmcp app (docs/mcp-server.md §1, D-167). xmcp provides the HTTP server, its middleware slot
 * and the Vercel build; every MCP request goes to createNettMcpHandler through src/middleware.ts,
 * so xmcp registers no tools, prompts, resources, skills or events of its own.
 *
 * Read at build time on its own, without the workspace: the values below that packages/mcp also
 * holds (the body ceiling, the CORS headers) are written out, and test/unit/config.test.ts fails
 * when they drift from packages/mcp's.
 */
import type { XmcpConfig } from 'xmcp';

/** What `GET /` answers: one line and a link, loading nothing. */
export const HOME_PAGE =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Nett MCP server</title></head>' +
  '<body><p>Nett MCP server, see <a href="https://nettsavings.com/mcp">https://nettsavings.com/mcp</a></p></body></html>';

const config: XmcpConfig = {
  http: {
    endpoint: '/mcp',
    // packages/mcp's MAX_REQUEST_BYTES: Express refuses a larger body before Nett sees it, and the
    // middleware hands that refusal to createNettMcpHandler, which answers as it always has.
    bodySizeLimit: 8 * 1024 * 1024,
    // No subscription streams: on Vercel an open one holds the invocation until it times out.
    maxSubscriptions: 0,
    // xmcp answers preflight requests itself, before the middleware. As strings, so xmcp adds none
    // of its own headers to these lists: a preflight carries what every answer carries (packages/mcp
    // CORS), plus `Access-Control-Allow-Credentials: false`, which xmcp always sends, and Express's
    // `X-Powered-By`, which only xmcp's own answers keep (the mount drops it from Nett's).
    cors: {
      origin: '*',
      methods: 'GET, POST, DELETE, OPTIONS',
      allowedHeaders:
        'authorization, content-type, accept, mcp-protocol-version, mcp-session-id, mcp-method, mcp-name, last-event-id',
      exposedHeaders: 'www-authenticate, retry-after, mcp-session-id, mcp-protocol-version',
      maxAge: 86_400,
    },
  },
  paths: { tools: false, prompts: false, resources: false, skills: false, events: false },
  template: {
    name: 'Nett',
    description: "Nett's MCP server. Connect an agent to https://mcp.nettsavings.com/mcp.",
    // In place of xmcp's page, which loads its fonts from Google: this one loads nothing.
    homePage: HOME_PAGE,
  },
};

export default config;
