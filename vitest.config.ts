import { defineConfig } from 'vitest/config';

/**
 * isolate: false — modules load once per worker, not per test file (much faster). The price is
 * that state leaks between files unless every file cleans up after itself: see AGENTS.md
 * "Test hygiene". sequence.shuffle runs files and tests in random order to flush leaks out.
 * *-db projects need the local Supabase stack (bun run db:start).
 */
const shared = { isolate: false, sequence: { shuffle: { files: true, tests: true } } } as const;
const db = {
  ...shared,
  testTimeout: 30_000,
  hookTimeout: 30_000,
  setupFiles: ['packages/server/test/db/setup.ts'],
};

export default defineConfig({
  test: {
    projects: [
      { test: { ...shared, name: 'core', include: ['packages/core/test/**/*.test.ts'] } },
      { test: { ...shared, name: 'server-unit', include: ['packages/server/test/unit/**/*.test.ts'] } },
      { test: { ...db, name: 'server-db', include: ['packages/server/test/db/**/*.test.ts'] } },
      { test: { ...shared, name: 'mcp-unit', include: ['packages/mcp/test/unit/**/*.test.ts'] } },
      { test: { ...db, name: 'mcp-db', include: ['packages/mcp/test/db/**/*.test.ts'] } },
      { test: { ...shared, name: 'app-api-unit', include: ['packages/app-api/test/unit/**/*.test.ts'] } },
      { test: { ...db, name: 'app-api-db', include: ['packages/app-api/test/db/**/*.test.ts'] } },
      { test: { ...shared, name: 'mcp-app-unit', include: ['apps/mcp/test/unit/**/*.test.ts'] } },
      {
        // The MCP host (apps/mcp) against its own xmcp builds: global setup builds them, and each
        // build's function (under .vercel/output) is loaded by Node as Vercel loads it, untransformed.
        // xmcp's runtime loads a .env from the working directory (the repo root here) when it starts:
        // pointed at nothing, so the tests read no .env.
        test: {
          ...db,
          name: 'mcp-app-db',
          include: ['apps/mcp/test/db/**/*.test.ts'],
          globalSetup: ['apps/mcp/test/build-apps.ts'],
          env: { DOTENV_CONFIG_PATH: '/dev/null', DOTENV_CONFIG_QUIET: 'true' },
          server: { deps: { external: [/\/\.vercel\/output\//u] } },
        },
      },
      {
        // The web app imports through its tsconfig alias '@/…' (apps/web/tsconfig.json paths).
        // 'server-only' resolves to its empty module, as Next resolves it on the server, so tests can
        // load server modules; anything that needs a request (cookies(), headers()) still throws.
        resolve: {
          alias: {
            '@/': decodeURIComponent(new URL('apps/web/src/', import.meta.url).pathname),
            'server-only': decodeURIComponent(
              new URL('apps/web/node_modules/server-only/empty.js', import.meta.url).pathname,
            ),
          },
        },
        test: { ...shared, name: 'web', include: ['apps/web/src/**/*.test.{ts,tsx}'] },
      },
    ],
  },
});
