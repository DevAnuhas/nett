/**
 * Start over's pure parts (src/workspace.ts): the lines of what it keeps, and the reset body. What
 * each deleted line holds is the server's (workspace.startOverCountText, tested there and in the DB
 * tests). The typed phrase and its rule are @nett/core's (typed-phrase.ts), shared with the web.
 */
import { describe, expect, it } from 'vitest';
import { workspace } from '@nett/server';
import { resetBody } from '../../src/schemas.ts';
import { keptLines } from '../../src/workspace.ts';

describe('keptLines', () => {
  it('lists what Start over keeps by label only, as the web does', () => {
    expect(keptLines()).toStrictEqual(workspace.startOverList('kept').map((label) => ({ label })));
  });
});

describe('resetBody', () => {
  it('takes the first day Nett counts and the typed phrase', () => {
    const body = { trackFrom: '2026-12-01', confirmation: 'Start over' };
    expect(resetBody.parse(body)).toStrictEqual(body);
  });

  it('refuses a missing or malformed day, a missing phrase and anything else', () => {
    const refused = [
      {},
      { confirmation: 'start over' },
      { trackFrom: '2026-12-01' },
      { trackFrom: null, confirmation: 'start over' },
      { trackFrom: '2026-12-1', confirmation: 'start over' },
      { trackFrom: '2026-12-01', confirmation: 1 },
      { trackFrom: '2026-12-01', confirmation: 'x'.repeat(101) },
      { trackFrom: '2026-12-01', confirmation: 'start over', keepAccounts: true },
    ];
    expect(refused.filter((body) => resetBody.safeParse(body).success)).toStrictEqual([]);
  });
});
