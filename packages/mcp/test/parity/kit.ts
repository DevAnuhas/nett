/**
 * Requests and answers for the parity suite: JSON-RPC over real Request/Response objects, as an MCP
 * client sends them to a host's resource URL, in both protocol eras. Synthetic data only.
 */
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import type { JWTPayload } from 'jose';
import { z } from 'zod';
import type { NettMcpOptions } from '../../src/server.ts';
import { TOOL_SCOPES } from '../../src/schemas.ts';
import { TOOL_NAMES } from '../../src/tools.ts';
import { testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { sampleUseCases } from '../db/fakes.ts';
import type { McpHandler, McpHost } from './host.ts';

export const ISSUER = 'https://project.supabase.test/auth/v1';
export const APP_URL = 'https://nett.example.test';
export const LEGACY_VERSION = '2025-06-18';
export const MODERN_VERSION = '2026-07-28';

export type Era = 'legacy' | 'modern';

export const READ_TOOLS = TOOL_NAMES.filter((n) => TOOL_SCOPES[n] === 'read');
export const WRITE_TOOLS = TOOL_NAMES.filter((n) => TOOL_SCOPES[n] === 'read_write');

export interface Keys {
  privateKey: CryptoKey;
  options: NettMcpOptions & { oauth: NonNullable<NettMcpOptions['oauth']> };
}

/** A signing key, and the options of a host that trusts it, with the sample use-cases. */
export async function setupKeys(host: McpHost): Promise<Keys> {
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'ES256', use: 'sig' };
  return {
    privateKey,
    options: {
      sql: testSql(),
      resourceUrl: host.resource,
      authorizationServer: ISSUER,
      oauth: { issuer: ISSUER, audience: 'authenticated', jwks: createLocalJWKSet({ keys: [jwk] }) },
      useCases: sampleUseCases(),
      appUrl: APP_URL,
    },
  };
}

export async function jwt(
  key: CryptoKey,
  claims: JWTPayload,
  opts: { issuer?: string; audience?: string; expiresIn?: string | number } = {},
): Promise<string> {
  return new SignJWT({ role: 'authenticated', ...claims })
    .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
    .setIssuer(opts.issuer ?? ISSUER)
    .setAudience(opts.audience ?? 'authenticated')
    .setIssuedAt()
    .setExpirationTime(opts.expiresIn ?? '5m')
    .sign(key);
}

const rpcResponse = z.looseObject({
  result: z.record(z.string(), z.unknown()).optional(),
  error: z.unknown().optional(),
});
export type RpcResponse = z.infer<typeof rpcResponse>;

const toolResult = z.looseObject({
  isError: z.boolean().optional(),
  structuredContent: z.record(z.string(), z.unknown()).optional(),
  content: z.array(z.looseObject({ text: z.string() })).default([]),
});
type ToolResult = z.infer<typeof toolResult>;

/** A tool's answer: whether it is an error, its text, and its structured content ({} when none). */
export interface ToolAnswer {
  status: number;
  isError: boolean;
  text: string;
  structured: Record<string, unknown>;
}

/** The tool answer in a tools/call response. */
export async function toolAnswerOf(res: Response): Promise<ToolAnswer> {
  const { status } = res;
  const body = await rpcBody(res);
  const result = toolResult.parse(body.result ?? {});
  return {
    status,
    isError: result.isError === true,
    text: result.content.map((c) => c.text).join(''),
    structured: result.structuredContent ?? {},
  };
}

/** The JSON-RPC response, whether it came back as JSON or as one SSE message. */
export async function rpcBody(res: Response): Promise<RpcResponse> {
  const text = await res.text();
  const sse = (res.headers.get('content-type') ?? '').includes('text/event-stream');
  const data = sse
    ? (text
        .split('\n')
        .find((line) => line.startsWith('data: '))
        ?.slice(6) ?? 'null')
    : text;
  return rpcResponse.parse(JSON.parse(data));
}

export interface ToolCall {
  name: string;
  args: unknown;
  era?: Era;
}

/** The answer to tools/list: status, the challenge and Retry-After, and the JSON error body if any. */
export interface Refusal {
  status: number;
  challenge: string | null;
  retryAfter: string | null;
  body: unknown;
}

/** The 401 an expired token gets: also what a token whose session has ended gets (D-118). */
export const ENDED = {
  status: 401,
  error: 'invalid_token',
  description: 'The access token is invalid, revoked or expired.',
};

export function endedShape(refusal: { status: number; body: unknown }): {
  status: number;
  error: string | null;
  description: string | null;
} {
  const body = z.looseObject({ error: z.string(), error_description: z.string() }).safeParse(refusal.body);
  return body.success
    ? { status: refusal.status, error: body.data.error, description: body.data.error_description }
    : { status: refusal.status, error: null, description: null };
}

/** `mcp.*` audit rows of `user`, oldest first, as `action:outcome`. */
export async function auditActions(user: TestUser, actorId?: string): Promise<string[]> {
  const rows =
    actorId === undefined
      ? await testSql()<{ action: string; outcome: string }[]>`
          select action, outcome from nett.audit_log
          where owner_id = ${user.userId} and action like 'mcp.%' order by id`
      : await testSql()<{ action: string; outcome: string }[]>`
          select action, outcome from nett.audit_log
          where owner_id = ${user.userId} and actor_id = ${actorId} and action like 'mcp.%' order by id`;
  return rows.map((r) => `${r.action}:${r.outcome}`);
}

/** The requests a client sends to one host, and readers for its answers. */
export interface HostKit {
  /** The host's origin, for paths outside the resource (the root metadata paths). */
  origin: string;
  rpcRequest: (token: string | null, method: string, params: Record<string, unknown>, era: Era) => Request;
  /** A 2025 request whose body is `text` exactly, as a client wrote it. */
  rawRequest: (token: string | null, text: string) => Request;
  legacyToolBatch: (token: string, calls: Record<string, unknown>[]) => Request;
  callResult: (
    handler: McpHandler,
    token: string,
    call: ToolCall,
  ) => Promise<{ status: number; result: ToolResult | undefined; error: unknown }>;
  toolText: (handler: McpHandler, token: string, call: ToolCall) => Promise<ToolAnswer>;
  statusOf: (handler: McpHandler, token: string) => Promise<number>;
  challenge: (handler: McpHandler, token: string) => Promise<[number, boolean]>;
  refusalOf: (handler: McpHandler, token: string) => Promise<Refusal>;
}

export function hostKit(host: McpHost): HostKit {
  const { origin } = new URL(host.resource);

  function rpcRequest(
    token: string | null,
    method: string,
    params: Record<string, unknown>,
    era: Era,
  ): Request {
    const modern = era === 'modern';
    const body = {
      jsonrpc: '2.0',
      id: 1,
      method,
      params: modern
        ? {
            ...params,
            _meta: {
              'io.modelcontextprotocol/protocolVersion': MODERN_VERSION,
              'io.modelcontextprotocol/clientInfo': { name: 'test-client', version: '1.0.0' },
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          }
        : params,
    };
    return new Request(host.resource, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': modern ? MODERN_VERSION : LEGACY_VERSION,
        ...(modern
          ? { 'mcp-method': method, ...(typeof params.name === 'string' ? { 'mcp-name': params.name } : {}) }
          : {}),
        ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(body),
    });
  }

  function rawRequest(token: string | null, text: string): Request {
    return new Request(host.resource, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': LEGACY_VERSION,
        ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      },
      body: text,
    });
  }

  function legacyToolBatch(token: string, calls: Record<string, unknown>[]): Request {
    return rawRequest(
      token,
      JSON.stringify(
        calls.map((params, i) => ({
          jsonrpc: '2.0',
          id: i + 1,
          method: 'tools/call',
          params,
        })),
      ),
    );
  }

  async function callResult(handler: McpHandler, token: string, call: ToolCall) {
    const res = await handler(
      rpcRequest(token, 'tools/call', { name: call.name, arguments: call.args }, call.era ?? 'legacy'),
    );
    const body = await rpcBody(res);
    return { status: res.status, result: toolResult.optional().parse(body.result), error: body.error };
  }

  async function toolText(handler: McpHandler, token: string, call: ToolCall): Promise<ToolAnswer> {
    return toolAnswerOf(
      await handler(
        rpcRequest(token, 'tools/call', { name: call.name, arguments: call.args }, call.era ?? 'legacy'),
      ),
    );
  }

  async function statusOf(handler: McpHandler, token: string): Promise<number> {
    const res = await handler(rpcRequest(token, 'tools/list', {}, 'legacy'));
    return res.status;
  }

  async function challenge(handler: McpHandler, token: string): Promise<[number, boolean]> {
    const res = await handler(rpcRequest(token, 'tools/list', {}, 'legacy'));
    return [res.status, (res.headers.get('www-authenticate') ?? '').includes('error="invalid_token"')];
  }

  async function refusalOf(handler: McpHandler, token: string): Promise<Refusal> {
    const res = await handler(rpcRequest(token, 'tools/list', {}, 'legacy'));
    const text = await res.text();
    return {
      status: res.status,
      challenge: res.headers.get('www-authenticate'),
      retryAfter: res.headers.get('retry-after'),
      body: res.status === 200 ? null : (JSON.parse(text) as unknown),
    };
  }

  return {
    origin,
    rpcRequest,
    rawRequest,
    legacyToolBatch,
    callResult,
    toolText,
    statusOf,
    challenge,
    refusalOf,
  };
}
