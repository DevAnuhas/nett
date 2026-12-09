/**
 * `normalizeSender` (D-132): every vector, and the properties every caller relies on.
 */
import { describe, expect, it } from 'vitest';
import { normalizeSender, UNKNOWN_SENDER } from '../src/sender.ts';
import { SENDER_VECTORS } from '../src/sender-vectors.ts';

describe('normalizeSender', () => {
  it.each(SENDER_VECTORS.map((v) => [v.input, v.output, v.why] as const))(
    '%j is %j (%s)',
    (input, output) => {
      expect(normalizeSender(input)).toBe(output);
    },
  );

  it('is idempotent: a stored sender normalises to itself', () => {
    const outputs = SENDER_VECTORS.map((v) => v.output);
    expect(outputs.map((o) => normalizeSender(o))).toStrictEqual(outputs);
  });

  it('calls a sender with nothing left the unknown sender', () => {
    expect(UNKNOWN_SENDER).toBe('');
    expect(normalizeSender('\t\n')).toBe(UNKNOWN_SENDER);
  });
});
