/**
 * The registrar registers /sw.js and, on a device that already runs a worker, asks for its update at
 * once (D-062). The browser's own check after a page load is not enough: Chromium holds it back while
 * the page keeps making requests, so an app in use kept a replaced worker, which relayed every full
 * page load, until it went quiet.
 */
import { describe, expect, it } from 'vitest';
import { registerWorker } from './service-worker-registrar';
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

const REGISTER = 'register /sw.js {"scope":"/","updateViaCache":"none"}';

describe('registerWorker', () => {
  it('asks a device that already runs a worker to update it at once', async () => {
    const c = container({ active: { state: 'activated' } });
    await registerWorker(c);
    expect(c.calls).toStrictEqual([REGISTER, 'update']);
  });

  it('does not ask again on a first registration: that is installing the worker already', async () => {
    const c = container({ active: null });
    await registerWorker(c);
    expect(c.calls).toStrictEqual([REGISTER]);
  });

  it('ignores an update that fails (offline) and a registration that is refused', async () => {
    const offline = container({ active: { state: 'activated' }, update: 'fails' });
    const refused = container({ active: null, register: 'fails' });
    await expect(Promise.all([registerWorker(offline), registerWorker(refused)])).resolves.toStrictEqual([
      undefined,
      undefined,
    ]);
    expect([offline.calls, refused.calls]).toStrictEqual([[REGISTER, 'update'], [REGISTER]]);
  });
});
