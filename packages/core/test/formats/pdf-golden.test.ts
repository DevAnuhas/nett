/**
 * The PDF reader's sheets frozen (docs/learned-formats.md §7.1, §10): Node gives exactly the
 * golden sheets, and pdf-golden.deno.ts holds Deno to the same file.
 */
import { describe, expect, it } from 'vitest';
import golden from './golden/pdf-sheets.json' with { type: 'json' };
import { goldenSheets } from './support/pdf-golden-cases.ts';

describe('the PDF reader in Node', () => {
  it('gives the golden sheets', async () => {
    expect(JSON.parse(await goldenSheets())).toStrictEqual(golden);
  });
});
