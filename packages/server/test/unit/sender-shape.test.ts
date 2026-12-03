/** Which senders may have their text routed by content (D-048): never a number. */
import { describe, expect, it } from 'vitest';
import { isNumberShapedSender } from '../../src/ingest.ts';

describe('isNumberShapedSender', () => {
  it('treats phone numbers and short codes of any length as numbers', () => {
    const numbers = ['+94 77 000 0000', '0770000000', '(011) 230-3050', '8888', '77', '+1.555.010.0000', '1'];
    expect(numbers.filter((s) => !isNumberShapedSender(s))).toStrictEqual([]);
  });

  it('treats names, bank ids, emoji and empty senders as not numbers', () => {
    const others = ['', 'Mum', 'COMBANK', 'SAMPATHTXN', 'Mum 2', 'Bank 1234', '❤️', '-', '+', '()'];
    expect(others.filter((s) => isNumberShapedSender(s))).toStrictEqual([]);
  });
});
