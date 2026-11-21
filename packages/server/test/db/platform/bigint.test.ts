/**
 * createDb parses bigint (all money columns, audit ids) into JS numbers, as db.ts documents, and
 * refuses values a number cannot hold exactly instead of silently rounding them.
 */
import { describe, expect, it } from 'vitest';
import { testSql } from '../helpers.ts';

describe('bigint columns', () => {
  it('come back as safe JS numbers', async () => {
    const rows = await testSql()<{ a: number; b: number; s: number; n: number | null }[]>`
      select 125000::bigint as a, (-9007199254740991)::bigint as b,
             sum(x)::bigint as s, null::bigint as n
      from (values (1), (2)) t(x)`;
    expect({ ...rows[0] }).toStrictEqual({ a: 125_000, b: -9_007_199_254_740_991, s: 3, n: null });
  });

  it('round-trip as parameters', async () => {
    const rows = await testSql()<{ v: number }[]>`select ${9_007_199_254_740_991}::bigint as v`;
    expect(rows[0]!.v).toBe(9_007_199_254_740_991);
  });

  it('refuse values beyond Number.MAX_SAFE_INTEGER', async () => {
    await expect(testSql()`select 9007199254740992::bigint as v`).rejects.toThrow(/MAX_SAFE_INTEGER/u);
  });
});
