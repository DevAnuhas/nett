/**
 * The worker's version: one per build, so each deploy installs a new worker that saves that build's
 * offline page and deletes the previous build's caches (D-063).
 */
import { describe, expect, it } from 'vitest';
import { resolveWorkerVersion, WORKER_VERSION_PATTERN, workerScriptUrl } from './version';

const SHA = '7655160c0ffee0000000000000000000000000ab';

describe('resolveWorkerVersion', () => {
  it('takes NETT_BUILD_ID first, as whoever builds set it', () => {
    expect(
      resolveWorkerVersion({ NETT_BUILD_ID: 'release-42', VERCEL_DEPLOYMENT_ID: 'dpl_Abc123' }, SHA),
    ).toBe('release-42');
  });

  it("takes Vercel's deployment id next: one per deployment", () => {
    expect(resolveWorkerVersion({ VERCEL_DEPLOYMENT_ID: 'dpl_Abc123' }, SHA)).toBe('dpl_Abc123');
  });

  it('falls back to the commit being built', () => {
    expect(resolveWorkerVersion({}, SHA)).toBe(SHA);
  });

  it('treats an empty variable as unset', () => {
    expect(resolveWorkerVersion({ NETT_BUILD_ID: '', VERCEL_DEPLOYMENT_ID: '' }, SHA)).toBe(SHA);
  });

  it('is null when nothing names the build (no variable, no git)', () => {
    expect(resolveWorkerVersion({}, null)).toBeNull();
  });

  it('refuses a version that cannot go in a URL or a cache name, wherever it came from', () => {
    expect(() => resolveWorkerVersion({ NETT_BUILD_ID: 'a b' }, SHA)).toThrow(/NETT_BUILD_ID/u);
    expect(() => resolveWorkerVersion({ VERCEL_DEPLOYMENT_ID: 'dpl/1?x' }, SHA)).toThrow(
      /VERCEL_DEPLOYMENT_ID/u,
    );
    expect(() => resolveWorkerVersion({}, 'x'.repeat(101))).toThrow(/git/u);
  });
});

describe('the version pattern', () => {
  it('accepts commit hashes, Vercel deployment ids and plain labels', () => {
    expect(
      [SHA, 'dpl_7Gw5ZMBpQA8h9GF832KGp7nwbuh3', 'release-42', 'e2e.1', 'x'.repeat(100)].map((v) =>
        WORKER_VERSION_PATTERN.test(v),
      ),
    ).toStrictEqual([true, true, true, true, true]);
  });

  it('refuses anything else', () => {
    expect(
      ['', 'a b', 'a/b', 'a?b', 'a&v=b', 'a%20', 'ü', 'x'.repeat(101)].map((v) =>
        WORKER_VERSION_PATTERN.test(v),
      ),
    ).toStrictEqual([false, false, false, false, false, false, false, false]);
  });
});

describe('workerScriptUrl', () => {
  it('carries the version in the URL, where the worker reads it back', () => {
    expect(workerScriptUrl('dpl_Abc123')).toBe('/sw.js?v=dpl_Abc123');
  });

  it('is the plain worker URL when the build has no version', () => {
    expect(workerScriptUrl(null)).toBe('/sw.js');
  });

  it('never builds a URL from a malformed version', () => {
    expect(workerScriptUrl('a&v=b')).toBe('/sw.js');
  });
});
