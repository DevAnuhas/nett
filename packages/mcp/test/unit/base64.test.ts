import { assert, property, uint8Array } from 'fast-check';
import { describe, expect, it } from 'vitest';
import { NettError } from '@nett/server/errors.ts';
import { decodeBase64 } from '../../src/base64.ts';

function encode(bytes: Uint8Array): string {
  return btoa(String.fromCodePoint(...bytes));
}

function decodeOutcome(text: string): string {
  try {
    decodeBase64(text, 10);
    return 'ok';
  } catch (error) {
    return error instanceof NettError ? error.code : 'other';
  }
}

describe('decodeBase64', () => {
  it('round-trips arbitrary bytes', () => {
    assert(
      property(uint8Array({ minLength: 1, maxLength: 512 }), (bytes) => {
        expect(decodeBase64(encode(bytes), 1024)).toStrictEqual(bytes);
      }),
    );
  });

  it('accepts url-safe alphabet, missing padding, whitespace and data URLs', () => {
    const bytes = new Uint8Array([251, 255, 191, 0, 1]);
    const standard = encode(bytes);
    const variants = [
      standard.replaceAll('+', '-').replaceAll('/', '_'),
      standard.replace(/[=]+$/u, ''),
      `  ${standard.slice(0, 4)}\n${standard.slice(4)}  `,
      `data:image/png;base64,${standard}`,
    ];
    for (const v of variants) expect(decodeBase64(v, 100)).toStrictEqual(bytes);
  });

  it('rejects invalid, empty and oversized files', () => {
    const attempts = ['not base64!', 'abcde', '', '====', encode(new Uint8Array(11))];
    const codes = attempts.map((a) => decodeOutcome(a));
    expect(codes).toStrictEqual([
      'invalid_input',
      'invalid_input',
      'invalid_input',
      'invalid_input',
      'invalid_input',
    ]);
  });
});
