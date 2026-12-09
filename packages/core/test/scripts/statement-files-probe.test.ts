/**
 * The PDF function's key probe (scripts/statement-files-probe.ts): each answer has its meaning,
 * and the line it prints never carries anything but the status and the meaning.
 */
import { describe, expect, it } from 'vitest';
import { probeLine } from '../../../../scripts/lib/statement-files-probe.ts';

describe('probeLine', () => {
  it.each([
    [415, /^415: accepted/u],
    [401, /^401: refused/u],
    [503, /^503: the PDF function holds no secret key/u],
    [500, /^500: an answer the probe doesn’t know/u],
  ])('says what %i means', (status, line) => {
    expect(probeLine(status)).toMatch(line);
  });
});
