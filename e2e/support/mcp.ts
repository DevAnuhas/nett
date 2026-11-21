/**
 * Minimal MCP client over streamable HTTP (JSON-RPC 2.0), dependency-free so the journeys test
 * the wire protocol an agent actually speaks. Handles JSON and SSE responses.
 */
import { e2eEnv } from './env.ts';

export interface McpResponse {
  status: number;
  wwwAuthenticate: string | null;
  result: unknown;
  error: unknown;
}

let nextId = 1;

function parseBody(contentType: string, text: string): unknown {
  if (contentType.includes('text/event-stream')) {
    const data = text
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter((line) => line.length > 0);
    const last = data.at(-1);
    return last === undefined ? null : JSON.parse(last);
  }
  return text.length > 0 ? JSON.parse(text) : null;
}

export async function mcpCall(
  token: string,
  method: string,
  params: Record<string, unknown> = {},
): Promise<McpResponse> {
  const id = nextId;
  nextId += 1;
  const res = await fetch(`${e2eEnv.functionsUrl}/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-11-25',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  const text = await res.text();
  const body = res.ok ? parseBody(res.headers.get('content-type') ?? '', text) : null;
  const get = (k: string): unknown =>
    typeof body === 'object' && body !== null ? Reflect.get(body, k) : undefined;
  return {
    status: res.status,
    wwwAuthenticate: res.headers.get('www-authenticate'),
    result: get('result'),
    error: get('error'),
  };
}

export async function initialize(token: string): Promise<McpResponse> {
  return mcpCall(token, 'initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'nett-e2e', version: '1.0.0' },
  });
}

/** Calls a tool and returns its parsed JSON payload (tools answer with one JSON text block). */
export async function callTool(
  token: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ response: McpResponse; data: unknown; isError: boolean }> {
  const response = await mcpCall(token, 'tools/call', { name, arguments: args });
  const { result } = response;
  const content: unknown =
    typeof result === 'object' && result !== null ? Reflect.get(result, 'content') : undefined;
  const isError = typeof result === 'object' && result !== null && Reflect.get(result, 'isError') === true;
  const first: unknown = Array.isArray(content) ? content[0] : undefined;
  const text: unknown = typeof first === 'object' && first !== null ? Reflect.get(first, 'text') : undefined;
  let data: unknown = text;
  if (typeof text === 'string') {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { response, data, isError };
}
