// oxlint-disable-next-line import/no-nodejs-modules -- next.config.ts runs in Node at build time: it asks git for the commit
import { execFile } from 'node:child_process';
// oxlint-disable-next-line import/no-nodejs-modules -- as above
import { promisify } from 'node:util';
import type { NextConfig } from 'next';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import { INSTITUTION_FILES_SOURCE, INSTITUTION_FILE_HEADERS } from './src/lib/institutions/files';
import { resolveWorkerVersion } from './src/lib/service-worker/version';
import { SHORTCUT_FILES_SOURCE, SHORTCUT_FILE_HEADERS } from './src/lib/shortcut/file';

/** The commit being built, or null outside a git checkout (a deploy from `git archive`). */
async function gitHead(): Promise<string | null> {
  // oxlint-disable-next-line typescript/strict-void-return -- execFile has a promisify.custom form resolving { stdout, stderr }; its ChildProcess return is not used
  const run = promisify(execFile);
  try {
    const { stdout } = await run('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
    return stdout.trim();
  } catch {
    return null;
  }
}

/**
 * The service worker's version for this build (D-063). A production build without one fails: its
 * worker would never be replaced, so devices would keep an old build's offline page and caches.
 */
async function workerVersionFor(phase: string): Promise<string> {
  const version = resolveWorkerVersion(
    { NETT_BUILD_ID: process.env.NETT_BUILD_ID, VERCEL_DEPLOYMENT_ID: process.env.VERCEL_DEPLOYMENT_ID },
    await gitHead(),
  );
  if (version !== null) return version;
  if (phase === PHASE_PRODUCTION_BUILD) {
    throw new Error(
      'No service worker version for this build: set NETT_BUILD_ID (scripts/deploy-web.sh passes the commit), or build on Vercel or from a git checkout (D-063).',
    );
  }
  return 'development';
}

const nextConfig = async (phase: string): Promise<NextConfig> => ({
  // Inlined at build time, in the browser too (env.ts workerVersion()).
  env: { NETT_WORKER_VERSION: await workerVersionFor(phase) },
  cacheComponents: true,
  partialPrefetching: true,
  // Workspace packages ship TypeScript source (with .ts import extensions, for Deno parity).
  transpilePackages: ['@nett/core', '@nett/server', '@nett/mcp'],
  serverExternalPackages: ['postgres'],
  // Screens are reviewed via screenshots; the floating dev badge would sit on top of the tab bar.
  devIndicators: false,
  experimental: {
    // Retries navigations and server actions when the connection returns; powers useOffline().
    useOffline: true,
    // Statement exports (CSV/XLSX) go through a server action.
    serverActions: { bodySizeLimit: '5mb' },
  },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      // Bank and wallet logos: inert when a file is opened on its own (D-050).
      { source: INSTITUTION_FILES_SOURCE, headers: [...INSTITUTION_FILE_HEADERS] },
      // The signed iPhone Shortcut: versioned, public, downloaded as nett.shortcut.
      { source: SHORTCUT_FILES_SOURCE, headers: [...SHORTCUT_FILE_HEADERS] },
      {
        source: '/sw.js',
        headers: [
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
});

export default nextConfig;
