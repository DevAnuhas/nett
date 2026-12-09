// Vitest's CSS pipeline empties .css imports even with ?raw, so the file is read as text.
// oxlint-disable-next-line import/no-nodejs-modules -- see above; tests run in Node
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { tokensCss } from '../../packages/tokens/src/index.ts';
import { TOKENS_CSS_PATH } from './gen-tokens-css.ts';

describe('the website’s tokens stylesheet', () => {
  it('is exactly what @nett/tokens generates: run bun scripts/site/gen-tokens-css.ts after a token changes', async () => {
    const committed = await readFile(new URL(`../../${TOKENS_CSS_PATH}`, import.meta.url), 'utf8');
    expect(committed).toBe(tokensCss());
  });
});
