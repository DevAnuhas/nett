/**
 * The web app's two pools (D-061). Only reads get a client query limit: a read-only transaction cut
 * short has no unknown outcome, a write's COMMIT would. (The deadline on a single pooled query,
 * withinDeadline, is tested with the server package: packages/server/test/unit/within-deadline.test.ts.)
 */
import { describe, expect, it } from 'vitest';
import { READ_POOL, WRITE_POOL } from './db.ts';

describe('the pools', () => {
  it('give reads a client query limit above the server’s 15 s statement limit, and writes none', () => {
    expect({ read: READ_POOL.queryTimeoutMs, writeHasOne: 'queryTimeoutMs' in WRITE_POOL }).toStrictEqual({
      read: 20_000,
      writeHasOne: false,
    });
  });
});
