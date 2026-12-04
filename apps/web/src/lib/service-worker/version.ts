/**
 * The service worker's version: one value per build (D-063). The registrar registers
 * /sw.js?v=<version>, so a deploy changes the worker's URL and the browser installs a new worker,
 * which saves that build's offline page and deletes every other build's cache.
 *
 * Pure: next.config.ts and the registrar both import it, so the build environment and the commit
 * are passed in.
 */

/**
 * What a version may contain: it becomes part of the worker's URL and of its cache name.
 * public/sw.js accepts exactly the same (`workerVersion` there).
 */
export const WORKER_VERSION_PATTERN = /^[\w.-]{1,100}$/u;

/** The build variables that can name a build. */
export interface BuildEnv {
  /** Set by whoever builds; scripts/deploy-web.sh passes the commit it deploys. */
  NETT_BUILD_ID?: string;
  /** Set by Vercel for every deployment, at build time. */
  VERCEL_DEPLOYMENT_ID?: string;
}

function checked(version: string, source: string): string {
  if (!WORKER_VERSION_PATTERN.test(version)) {
    throw new Error(
      `${source} gives the service worker version ${JSON.stringify(version)}: use 1 to 100 letters, digits, "_", "." or "-"`,
    );
  }
  return version;
}

/**
 * The build's worker version: NETT_BUILD_ID, else VERCEL_DEPLOYMENT_ID, else the commit being built
 * (`gitHead`, null outside a git checkout). Null when nothing names the build. A value that could not
 * go in a URL or a cache name throws, naming where it came from.
 */
export function resolveWorkerVersion(env: BuildEnv, gitHead: string | null): string | null {
  for (const name of ['NETT_BUILD_ID', 'VERCEL_DEPLOYMENT_ID'] as const) {
    const value = env[name];
    if (value !== undefined && value !== '') return checked(value, name);
  }
  return gitHead === null ? null : checked(gitHead, 'git rev-parse HEAD');
}

/** The worker's URL for a build. Without a valid version it is the plain /sw.js (the worker then names itself "unversioned"). */
export function workerScriptUrl(version: string | null): string {
  if (version === null || !WORKER_VERSION_PATTERN.test(version)) return '/sw.js';
  return `/sw.js?v=${version}`;
}
