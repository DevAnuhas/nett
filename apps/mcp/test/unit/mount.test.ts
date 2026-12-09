/** The paths apps/mcp hands to createNettMcpHandler (src/mount.ts); every other path is a 404. */
import { describe, expect, it } from 'vitest';
import { isMountedPath } from '../../src/mount.ts';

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
    '/.well-known/oauth-authorization-server',
  ])('leaves %s to the 404', (path) => {
    expect(isMountedPath(path)).toBe(false);
  });
});
