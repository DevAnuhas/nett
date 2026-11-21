/** How Postgres values arrive in TypeScript (db.ts createDb types). Money depends on this. */
import { describe, expect, it } from 'vitest';
import { parseInt8 } from '../../src/db.ts';
import { testSql } from './helpers.ts';

describe('postgres value types', () => {
  it('returns bigint columns as safe JS numbers', async () => {
    const [row] = await testSql()<{ n: unknown }[]>`select 123456789012::bigint as n`;
    expect(row?.n).toBe(123_456_789_012);
  });

  it('refuses int8 values beyond the safe integer range', () => {
    expect(() => parseInt8('9007199254740993')).toThrow(RangeError);
    expect(parseInt8('-9007199254740991')).toBe(-9_007_199_254_740_991);
  });

  it('returns dates as YYYY-MM-DD strings', async () => {
    const [row] = await testSql()<{ d: unknown }[]>`select '2026-11-17'::date as d`;
    expect(row?.d).toBe('2026-11-17');
  });

  it('accepts date strings as parameters', async () => {
    const [row] = await testSql()<{ d: unknown }[]>`select (${'2026-02-28'}::date + 1) as d`;
    expect(row?.d).toBe('2026-03-01');
  });

  it('returns numeric aggregates as strings unless cast back to bigint', async () => {
    const [row] = await testSql()<{ s: unknown; b: unknown }[]>`
      select sum(x) as s, sum(x)::bigint as b from (values (1::bigint), (2::bigint)) as v(x)`;
    expect(row).toStrictEqual({ s: '3', b: 3 });
  });
});
