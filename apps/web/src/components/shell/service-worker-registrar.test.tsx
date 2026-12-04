// @vitest-environment happy-dom
/**
 * The registrar registers this build's worker (/sw.js?v=<build>, D-063) and, on a device that already
 * runs a worker, asks for its update at once (D-062). The browser's own check after a page load is not enough: Chromium holds it back while
 * the page keeps making requests, so an app in use kept a replaced worker, which relayed every full
 * page load, until it went quiet.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerWorker, ServiceWorkerRegistrar } from './service-worker-registrar';
import type { WorkerContainerLike } from './service-worker-registrar';

/** A container whose registration has `active` as given; `calls` records what the registrar asked. */
function container(opts: {
  active: unknown;
  register?: 'fails';
  update?: 'fails';
}): WorkerContainerLike & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    register: async (url, options) => {
      calls.push(`register ${url} ${JSON.stringify(options)}`);
      if (opts.register === 'fails') throw new Error('SecurityError: registration refused');
      return {
        active: opts.active,
        update: async () => {
          calls.push('update');
          if (opts.update === 'fails') {
            throw new TypeError('Failed to update: the script could not be fetched');
          }
        },
      };
    },
  };
}

const URL_FOR_BUILD = '/sw.js?v=build-7';
const REGISTER = `register ${URL_FOR_BUILD} {"scope":"/","updateViaCache":"none"}`;

describe('registerWorker', () => {
  it('asks a device that already runs a worker to update it at once', async () => {
    const c = container({ active: { state: 'activated' } });
    await registerWorker(c, URL_FOR_BUILD);
    expect(c.calls).toStrictEqual([REGISTER, 'update']);
  });

  it('does not ask again on a first registration: that is installing the worker already', async () => {
    const c = container({ active: null });
    await registerWorker(c, URL_FOR_BUILD);
    expect(c.calls).toStrictEqual([REGISTER]);
  });

  it('ignores an update that fails (offline) and a registration that is refused', async () => {
    const offline = container({ active: { state: 'activated' }, update: 'fails' });
    const refused = container({ active: null, register: 'fails' });
    await expect(
      Promise.all([registerWorker(offline, URL_FOR_BUILD), registerWorker(refused, URL_FOR_BUILD)]),
    ).resolves.toStrictEqual([undefined, undefined]);
    expect([offline.calls, refused.calls]).toStrictEqual([[REGISTER, 'update'], [REGISTER]]);
  });
});

/** Renders the registrar as a build for `env` with worker version `version`; what it asked the browser. */
function renderIn(env: 'production' | 'development', version: string): string[] {
  const c = container({ active: null });
  vi.stubEnv('NODE_ENV', env);
  vi.stubEnv('NETT_WORKER_VERSION', version);
  vi.stubGlobal('navigator', { serviceWorker: c });
  render(<ServiceWorkerRegistrar />);
  return c.calls;
}

describe('the registrar in the root layout', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("registers this build's worker in a production build", () => {
    expect(renderIn('production', 'build-7')).toStrictEqual([REGISTER]);
  });

  it('registers nothing in development, where a caching worker would serve stale bundles', () => {
    expect(renderIn('development', 'build-7')).toStrictEqual([]);
  });
});
