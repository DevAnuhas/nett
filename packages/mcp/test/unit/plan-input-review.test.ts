/**
 * Review-23: set_plan's own `uuid` (plan-input.ts) lower-cases like the shared one in schemas.ts,
 * so every id field of every section takes Swift's upper-case `uuidString`.
 */
import { describe, expect, it } from 'vitest';
import { effectiveSchemas } from '../../src/tools.ts';
import { CASES } from '../cases.ts';

const ANY_UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu;
const UPPER_UUID = /[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}/u;

describe('set_plan ids (review-23)', () => {
  it('every good input with its ids upper-cased parses to lower-case ids', () => {
    const upper = CASES.set_plan.good.map(
      (input) => JSON.parse(JSON.stringify(input).replaceAll(ANY_UUID, (id) => id.toUpperCase())) as unknown,
    );
    expect(upper.some((input) => UPPER_UUID.test(JSON.stringify(input)))).toBe(true);
    const leftUpper = upper
      .map((input) => JSON.stringify(effectiveSchemas.set_plan.parse(input)))
      .filter((out) => UPPER_UUID.test(out));
    expect(leftUpper).toStrictEqual([]);
  });
});
