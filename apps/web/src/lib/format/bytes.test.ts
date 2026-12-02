import { describe, expect, it } from 'vitest';
import { formatBytes } from './bytes.ts';

describe('formatBytes', () => {
  it.each([
    [1, '1 byte'],
    [820, '820 bytes'],
    [14_336, '14 KB'],
    [1_258_291, '1.2 MB'],
    [5 * 1024 * 1024, '5.0 MB'],
  ])('%d -> %s', (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text);
  });
});
