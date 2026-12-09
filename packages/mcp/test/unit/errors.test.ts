import { describe, expect, it } from 'vitest';
import { NettError } from '@nett/server';
import { toolErrorResult } from '../../src/call.ts';

describe('a likely bank feed duplicate, as the agent receives it', () => {
  it('names the refusal and the existing payments, and nothing else of the detail', () => {
    const id = '0b6b1c2e-4f3a-4c5d-8e9f-a0b1c2d3e4f5';
    const message = 'This may already be in the bank feed: Rs 12.01 out on 3 Dec. Nothing was added.';
    const result = toolErrorResult(
      new NettError('conflict', message, {
        refusal: 'bank_feed_duplicate',
        transactionIds: [id, 'not-an-id', 7],
        text: 'synthetic',
      }),
    );
    expect(result).toStrictEqual({
      content: [{ type: 'text', text: `Error (conflict: bank_feed_duplicate): ${message}` }],
      isError: true,
      structuredContent: {
        error: { code: 'conflict', message, refusal: 'bank_feed_duplicate', transactionIds: [id] },
      },
    });
  });
});
