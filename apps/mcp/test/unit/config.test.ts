/**
 * xmcp.config.ts is read by xmcp at build time without the workspace, so it writes out values
 * packages/mcp also holds: these must never drift from packages/mcp's.
 */
import { describe, expect, it } from 'vitest';
import { CORS, MAX_REQUEST_BYTES } from '@nett/mcp';
import config, { HOME_PAGE } from '../../xmcp.config.ts';

function http() {
  const value = config.http;
  if (typeof value !== 'object') throw new TypeError('xmcp.config.ts has no http object');
  return value;
}

describe('xmcp.config.ts', () => {
  it("takes bodies up to packages/mcp's ceiling, so Express refuses exactly what the handler would", () => {
    expect(http().bodySizeLimit).toBe(MAX_REQUEST_BYTES);
  });

  it('answers preflight requests with the CORS headers every answer carries', () => {
    const { cors } = http();
    expect({
      'access-control-allow-origin': cors?.origin,
      'access-control-allow-methods': cors?.methods,
      'access-control-allow-headers': cors?.allowedHeaders,
      'access-control-expose-headers': cors?.exposedHeaders,
      'access-control-max-age': String(cors?.maxAge),
    }).toStrictEqual(CORS);
  });

  it('serves the endpoint at /mcp, holds no subscription stream open, and registers nothing of its own', () => {
    expect({
      endpoint: http().endpoint,
      maxSubscriptions: http().maxSubscriptions,
      paths: config.paths,
    }).toStrictEqual({
      endpoint: '/mcp',
      maxSubscriptions: 0,
      paths: { tools: false, prompts: false, resources: false, skills: false, events: false },
    });
  });

  it('serves a home page that loads nothing and names only the MCP server and its guide', () => {
    expect({
      page: config.template?.homePage,
      loads: /<(?:script|link|img|iframe|style)\b|\bsrc=|url\(/iu.test(HOME_PAGE),
      text: HOME_PAGE.replaceAll(/<[^>]+>/gu, ''),
    }).toStrictEqual({
      page: HOME_PAGE,
      loads: false,
      text: 'Nett MCP serverNett MCP server, see https://nettsavings.com/mcp',
    });
  });
});
