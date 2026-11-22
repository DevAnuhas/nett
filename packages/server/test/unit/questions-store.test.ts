import { describe, expect, it } from 'vitest';
import { pushBody } from '../../src/questions-store.ts';

describe('pushBody', () => {
  it('turns control characters from an SMS merchant into spaces', () => {
    expect(pushBody('Rs 25,000.00 at SAMPLE\u0007SHOP\u0000\u001F\u007F?')).toBe(
      'Rs 25,000.00 at SAMPLE SHOP   ?',
    );
  });

  it('leaves an ordinary prompt (non-ASCII included) untouched', () => {
    const prompt = 'Rs 1,250.00 at SAMPLE CAFÉ — what was it?';
    expect(pushBody(prompt)).toBe(prompt);
  });
});
