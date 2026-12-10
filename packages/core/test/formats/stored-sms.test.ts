/**
 * What is stored of a bank text its reader could not read exactly (D-139): every digit masked, in
 * any script, so a one-time code inside it is never kept; the opening's figure alone stays.
 */
import { describe, expect, it } from 'vitest';
import { maskedSmsBody } from '../../src/formats/stored-sms.ts';

const ALERT = 'LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001\n26/11/2026 14:14:01 000000';

describe('maskedSmsBody', () => {
  it('masks every word with a digit in it, keeping the words and the lines', () => {
    expect(maskedSmsBody(ALERT, null)).toBe(
      'LKR ###.## debited from AC **#### via POS at SAMPLE CAFE ########\n##/##/#### ##:##:## ######',
    );
  });

  it('keeps the opening figure it is told to keep, and nothing after it', () => {
    expect(maskedSmsBody(ALERT, { start: 0, end: 'LKR 500.00'.length })).toBe(
      'LKR 500.00 debited from AC **#### via POS at SAMPLE CAFE ########\n##/##/#### ##:##:## ######',
    );
  });

  it.each([
    ['Tamil digits', 'code ௦௦௦௦௦௦'],
    ['Arabic-Indic digits', 'code ٠٠٠٠٠٠'],
    ['full-width digits', 'code ０００００００'],
    ['circled numbers', 'code ①②③④⑤⑥'],
    ['digits glued to letters', 'codeA1B2C3 FT000000AB'],
    ['digits in brackets and after a full stop', 'XXXX0001.(000000)'],
    ['an email address with digits', 'to user000000@example.com'],
  ])('leaves no digit of %s', (_name, text) => {
    expect(maskedSmsBody(text, null)).not.toMatch(/\p{N}/u);
  });

  it('keeps at most the whole text, and never a negative count', () => {
    expect(maskedSmsBody('LKR 500.00', { start: 0, end: 99 })).toBe('LKR 500.00');
    expect(maskedSmsBody('LKR 500.00', { start: -3, end: -1 })).toBe('LKR ###.##');
  });
});
