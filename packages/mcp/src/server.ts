/**
 * The remote MCP endpoint as one Web-standard fetch handler (Node and Deno). The Supabase Edge
 * Function only builds the config and calls Deno.serve; tests drive it with real Requests.
 *
 * - GET  <resource>/.well-known/oauth-protected-resource  -> RFC 9728 metadata (public)
 * - any other request needs a bearer token; a missing/invalid one gets 401 with
 *   `WWW-Authenticate: Bearer resource_metadata="…"` so OAuth clients can discover Supabase Auth.
 * - authenticated requests go to the stateless `createMcpHandler` (both protocol eras). The
 *   server is built per request with the caller bound in, using a low-level `Server` so that every
 *   tools/call, including invalid input and scope denials, takes the audited path in call.ts.
 */
import { Server, createMcpHandler } from '@modelcontextprotocol/server';
import type { McpRequestContext, Tool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { authenticate } from './auth.ts';
import type { AuthConfig, AuthRefused, AuthUnavailable } from './auth.ts';
import { AgentPrincipal, callTool } from './call.ts';
import type { CallDeps } from './call.ts';
import { SERVER_INSTRUCTIONS, TOOL_TEXT } from './descriptions.ts';
import { TOOL_SCOPES, inputSchemas } from './schemas.ts';
import { TOOL_NAMES } from './tools.ts';
import type { ToolName } from './schemas.ts';

export const SERVER_INFO = { name: 'nett', title: 'Nett', version: '1.0.0' } as const;

/** Statement and receipt files arrive base64-encoded inside the JSON-RPC body (up to ~7 MB). */
const MAX_REQUEST_BYTES = 8 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 96 * 1024;

const previewEnvelope = z.looseObject({
  method: z.literal('tools/call'),
  params: z.looseObject({ name: z.literal('preview_bank_feed') }),
});

/** Determine whether authorization may update usage without trusting an MCP routing header. */
type Envelope = 'preview' | 'ordinary' | 'large';

async function classifyEnvelope(req: Request): Promise<Envelope> {
  if (req.method !== 'POST' || req.body === null) return 'ordinary';
  if (Number(req.headers.get('content-length') ?? 0) > MAX_PREVIEW_BYTES) return 'large';
  const reader = req.clone().body?.getReader();
  if (reader === undefined) return 'large';
  const decoder = new TextDecoder();
  let size = 0;
  let body = '';
  try {
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- read one bounded stream chunk at a time
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_PREVIEW_BYTES) return 'large';
      body += decoder.decode(value, { stream: true });
    }
    // The transport also accepts JSON-RPC request arrays on its legacy protocol.
    const message: unknown = JSON.parse(body + decoder.decode());
    const requests = Array.isArray(message) ? message : [message];
    return requests.some((request: unknown) => previewEnvelope.safeParse(request).success)
      ? 'preview'
      : 'ordinary';
  } catch {
    // If the SDK can recover a request we could not classify, authenticate read-only first.
    return 'large';
  } finally {
    // The request served by the SDK is the other branch of this tee. Do not await its drain.
    // oxlint-disable-next-line typescript/no-floating-promises, promise/prefer-await-to-then -- do not block the SDK's tee branch
    reader.cancel().catch(() => null);
  }
}

export interface NettMcpOptions extends CallDeps, Omit<AuthConfig, 'sql'> {
  /** Public URL of the MCP endpoint (the protected resource), e.g. https://<ref>.supabase.co/functions/v1/mcp */
  resourceUrl: string;
  /** OAuth authorization server for clients to discover, e.g. https://<ref>.supabase.co/auth/v1. Null: PAT only. */
  authorizationServer: string | null;
  onError?: (error: Error) => void;
  /**
   * Why an OAuth token's session could not be checked (the database's error, or the deadline): the
   * request got a 503. Only this, never the transport's errors, whose messages can quote the request.
   * For the log only, never sent to the client.
   */
  onSessionCheckError?: (error: Error) => void;
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers':
    'authorization, content-type, accept, mcp-protocol-version, mcp-session-id, mcp-method, mcp-name, last-event-id',
  'access-control-expose-headers': 'www-authenticate, retry-after, mcp-session-id, mcp-protocol-version',
  'access-control-max-age': '86400',
} as const;

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [key, value] of Object.entries(CORS)) headers.set(key, value);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export function metadataUrl(resourceUrl: string): string {
  return `${resourceUrl.replace(/\/+$/u, '')}/.well-known/oauth-protected-resource`;
}

export interface ProtectedResourceMetadata {
  resource: string;
  authorization_servers: string[];
  bearer_methods_supported: string[];
  resource_name: string;
  resource_documentation?: string;
}

/** RFC 9728 Protected Resource Metadata. */
export function protectedResourceMetadata(
  opts: Pick<NettMcpOptions, 'resourceUrl' | 'authorizationServer' | 'appUrl'>,
): ProtectedResourceMetadata {
  return {
    resource: opts.resourceUrl.replace(/\/+$/u, ''),
    authorization_servers: opts.authorizationServer === null ? [] : [opts.authorizationServer],
    bearer_methods_supported: ['header'],
    resource_name: 'Nett',
    ...(opts.appUrl === null || opts.appUrl === undefined ? {} : { resource_documentation: opts.appUrl }),
  };
}

function quote(value: string): string {
  return value.replaceAll('\\', String.raw`\\`).replaceAll('"', String.raw`\"`);
}

export function unauthorized(result: AuthRefused, resourceUrl: string): Response {
  const parts = [`resource_metadata="${quote(metadataUrl(resourceUrl))}"`];
  if (result.error !== null) {
    parts.push(`error="${result.error}"`, `error_description="${quote(result.description)}"`);
  }
  return Response.json(
    { error: result.error ?? 'unauthorized', error_description: result.description },
    {
      status: 401,
      headers: { 'www-authenticate': `Bearer ${parts.join(', ')}`, 'cache-control': 'no-store' },
    },
  );
}

/**
 * The key set could not be read, or the database could not say whether the token's session is live,
 * so the token was checked neither way: 503 with Retry-After and no challenge, so an MCP client
 * retries instead of dropping or re-authorising its connection.
 */
export function unavailable(result: AuthUnavailable): Response {
  return Response.json(
    { error: 'temporarily_unavailable', error_description: result.description },
    {
      status: 503,
      headers: { 'retry-after': String(result.retryAfterSeconds), 'cache-control': 'no-store' },
    },
  );
}

/** JSON Schema of an input schema; MCP requires an object at the root. */
function objectSchema(name: ToolName): Tool['inputSchema'] {
  const json: Record<string, unknown> = z.toJSONSchema(inputSchemas[name], {
    io: 'input',
    unrepresentable: 'any',
  });
  if (json.type !== 'object') throw new Error(`input schema of ${name} is not an object`);
  return { ...json, type: 'object' };
}

/** tools/list entries: JSON Schema of each advertised input schema plus behaviour annotations. */
export function listedTools(): Tool[] {
  return TOOL_NAMES.map((name) => {
    const write = TOOL_SCOPES[name] === 'read_write';
    return {
      name,
      title: TOOL_TEXT[name].title,
      description: `${TOOL_TEXT[name].description}\n\nAccess: ${write ? 'read+write token' : 'any token (read-only)'}.`,
      inputSchema: objectSchema(name),
      annotations: {
        title: TOOL_TEXT[name].title,
        readOnlyHint: !write,
        destructiveHint: name === 'undo_rule',
        idempotentHint: !write || name === 'undo_rule' || name === 'apply_bank_feed',
        openWorldHint: false,
      },
    };
  });
}

// The low-level Server on purpose: Nett owns tools/list and tools/call so that every call, including
// invalid input and scope denials, is audited (McpServer validates input before the handler runs).
function buildServer(
  deps: CallDeps,
  principal: AgentPrincipal,
  previewLookup: boolean,
  deferred: DeferredAuth | null,
) {
  // oxlint-disable-next-line typescript/no-deprecated -- see above
  const server = new Server(SERVER_INFO, { capabilities: { tools: {} }, instructions: SERVER_INSTRUCTIONS });
  server.setRequestHandler('tools/list', () => ({ tools: listedTools() }));
  server.setRequestHandler('tools/call', async (request) => {
    if (request.params.name === 'preview_bank_feed') {
      if (!previewLookup) {
        return {
          isError: true,
          content: [{ type: 'text', text: 'Error (invalid_input): Preview requests must fit in 96 KiB.' }],
        };
      }
      return callTool(deps, principal, request.params.name, request.params.arguments);
    }
    const caller = deferred === null ? principal : await deferred.resolve();
    if (caller === null) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Error (permission_denied): Authenticate again and retry.' }],
      };
    }
    return callTool(deps, caller, request.params.name, request.params.arguments);
  });
  return server;
}

/** Large supported tool calls still use normal credential resolution after SDK parsing. */
class DeferredAuth {
  readonly resolve: () => Promise<AgentPrincipal | null>;

  constructor(resolve: () => Promise<AgentPrincipal | null>) {
    this.resolve = resolve;
  }
}

function principalOf(ctx: McpRequestContext): AgentPrincipal {
  const candidate: unknown = ctx.authInfo?.extra?.principal;
  if (!(candidate instanceof AgentPrincipal)) {
    throw new TypeError('MCP request reached the server unauthenticated');
  }
  return candidate;
}

/** What `onSessionCheckError` is given: the error itself, or one standing for a thrown non-error. */
function asError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error('a non-error was thrown', { cause });
}

function isMetadataPath(pathname: string): boolean {
  return /\/\.well-known\/oauth-protected-resource(?:\/.*)?$/u.test(pathname);
}

export function createNettMcpHandler(opts: NettMcpOptions): (req: Request) => Promise<Response> {
  const deps: CallDeps = {
    sql: opts.sql,
    useCases: opts.useCases,
    now: opts.now,
    appUrl: opts.appUrl,
    aiPorts: opts.aiPorts,
  };
  const mcp = createMcpHandler(
    (ctx) => {
      const extra = ctx.authInfo?.extra;
      const deferred = extra?.deferred;
      return buildServer(
        deps,
        principalOf(ctx),
        extra?.previewLookup === true,
        deferred instanceof DeferredAuth ? deferred : null,
      );
    },
    {
      legacy: 'stateless',
      maxRequestBodySize: MAX_REQUEST_BYTES,
      onerror: opts.onError,
    },
  );

  return async (req) => {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return withCors(new Response(null, { status: 204 }));
    if (isMetadataPath(url.pathname)) {
      if (req.method !== 'GET') {
        return withCors(new Response(null, { status: 405, headers: { allow: 'GET' } }));
      }
      return withCors(
        Response.json(protectedResourceMetadata(opts), { headers: { 'cache-control': 'max-age=3600' } }),
      );
    }
    const header = req.headers.get('authorization');
    const token = /^Bearer[ ]+(?<token>\S+)[ ]*$/iu.exec(header ?? '')?.groups?.token ?? null;
    const envelope = token === null ? 'ordinary' : await classifyEnvelope(req);
    const authConfig = {
      sql: opts.sql,
      oauth: opts.oauth,
      sessionCheckTimeoutMs: opts.sessionCheckTimeoutMs,
    };
    const auth = await authenticate(token, { ...authConfig, readOnlyLookup: envelope !== 'ordinary' });
    if (!auth.ok) {
      if (auth.error !== 'unavailable') return withCors(unauthorized(auth, opts.resourceUrl));
      if (auth.cause !== undefined) opts.onSessionCheckError?.(asError(auth.cause));
      return withCors(unavailable(auth));
    }
    const deferred =
      envelope === 'ordinary'
        ? null
        : new DeferredAuth(async () => {
            const refreshed = await authenticate(token, authConfig);
            if (!refreshed.ok && refreshed.error === 'unavailable' && refreshed.cause !== undefined) {
              opts.onSessionCheckError?.(asError(refreshed.cause));
            }
            return refreshed.ok ? refreshed.principal : null;
          });
    const response = await mcp.fetch(req, {
      authInfo: {
        token: '[redacted]',
        clientId: auth.principal.actor.id ?? auth.principal.actor.type,
        scopes: [auth.principal.scope],
        extra: { principal: auth.principal, previewLookup: envelope === 'preview', deferred },
      },
    });
    return withCors(response);
  };
}
