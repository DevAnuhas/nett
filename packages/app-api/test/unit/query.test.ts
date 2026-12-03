/** Query strings to objects for GET inputs (TransactionFilter, SpendingQuery, limits). */
import { describe, expect, it } from 'vitest';
import { queryObject } from '../../src/query.ts';
import { TRANSACTIONS_QUERY, homeQuery, spendingQuery, transactionsQuery } from '../../src/schemas.ts';

function q(text: string): URLSearchParams {
  return new URLSearchParams(text);
}

describe('queryObject', () => {
  it('splits comma lists and merges a repeated list key', () => {
    expect(queryObject(q('state=estimated,confirmed&state=needs_review'), TRANSACTIONS_QUERY)).toStrictEqual({
      state: ['estimated', 'confirmed', 'needs_review'],
    });
  });

  it('trims list items and drops empty ones; an all-empty list is left out', () => {
    expect(queryObject(q('kind= purchase ,,refund,'), TRANSACTIONS_QUERY)).toStrictEqual({
      kind: ['purchase', 'refund'],
    });
    expect(queryObject(q('kind=,,'), TRANSACTIONS_QUERY)).toStrictEqual({});
  });

  it('reads whole numbers, negative ones too, and refuses anything else', () => {
    expect(queryObject(q('limit=50&minAbsMinor=-5'), TRANSACTIONS_QUERY)).toStrictEqual({
      limit: 50,
      minAbsMinor: -5,
    });
    for (const bad of ['5.5', '1e3', 'ten', '0x10', '9999999999999999']) {
      expect(() => queryObject(q(`limit=${bad}`), TRANSACTIONS_QUERY)).toThrow(
        'limit must be a whole number',
      );
    }
  });

  it('reads booleans as true / false only', () => {
    expect(queryObject(q('includeProjects=true'), { includeProjects: 'bool' })).toStrictEqual({
      includeProjects: true,
    });
    expect(queryObject(q('includeProjects=false'), { includeProjects: 'bool' })).toStrictEqual({
      includeProjects: false,
    });
    expect(() => queryObject(q('includeProjects=1'), { includeProjects: 'bool' })).toThrow('true or false');
  });

  it('treats an empty value as absent', () => {
    expect(queryObject(q('search=&limit='), TRANSACTIONS_QUERY)).toStrictEqual({});
  });

  it('refuses unknown keys and repeated single values', () => {
    expect(() => queryObject(q('sort=date'), TRANSACTIONS_QUERY)).toThrow('unknown query parameter "sort"');
    expect(() => queryObject(q('limit=1&limit=2'), TRANSACTIONS_QUERY)).toThrow('given more than once');
  });

  it('refuses an over-long query string', () => {
    expect(() => queryObject(q(`search=${'a'.repeat(2100)}`), TRANSACTIONS_QUERY)).toThrow('too long');
  });

  it('keeps plain strings as given (search, cursor, dates)', () => {
    expect(queryObject(q('search=sample%20cafe&from=2026-11-01'), TRANSACTIONS_QUERY)).toStrictEqual({
      search: 'sample cafe',
      from: '2026-11-01',
    });
  });
});

describe('query schemas', () => {
  it('validates a full TransactionFilter, the app-only filters included', () => {
    const parsed = transactionsQuery.parse(
      queryObject(
        q('state=estimated&kind=purchase,refund&minAbsMinor=1000&limit=20&search=cafe'),
        TRANSACTIONS_QUERY,
      ),
    );
    expect(parsed).toStrictEqual({
      state: ['estimated'],
      kind: ['purchase', 'refund'],
      minAbsMinor: 1000,
      limit: 20,
      search: 'cafe',
    });
  });

  it('defaults limit to 50 and refuses unknown states and kinds', () => {
    expect(transactionsQuery.parse({})).toStrictEqual({ limit: 50 });
    expect(transactionsQuery.safeParse({ state: ['pending'] }).success).toBe(false);
    expect(transactionsQuery.safeParse({ kind: ['gift'] }).success).toBe(false);
    expect(transactionsQuery.safeParse({ minAbsMinor: -1 }).success).toBe(false);
  });

  it('defaults the Home queue to 6 and caps it at 20', () => {
    expect(homeQuery.parse({})).toStrictEqual({ queueLimit: 6 });
    expect(homeQuery.safeParse({ queueLimit: 21 }).success).toBe(false);
    expect(homeQuery.safeParse({ queueLimit: 0 }).success).toBe(false);
  });

  it('takes SpendingQuery as MCP does', () => {
    expect(spendingQuery.parse({})).toStrictEqual({ groupBy: 'category', includeProjects: false });
    expect(spendingQuery.safeParse({ groupBy: 'week' }).success).toBe(false);
    expect(spendingQuery.safeParse({ from: '1 Nov' }).success).toBe(false);
  });
});
