/**
 * Writes the website's tokens stylesheet from @nett/tokens, the one source of the design system's
 * values. The file is committed, and gen-tokens-css.test.ts fails when it and the tokens differ.
 *
 * Usage, from the repo root: bun scripts/site/gen-tokens-css.ts
 */
import { writeFile } from 'node:fs/promises';
import process from 'node:process';
import { tokensCss } from '../../packages/tokens/src/index.ts';

/** Repo-relative path of the generated stylesheet. */
export const TOKENS_CSS_PATH = 'apps/site/src/styles/tokens.css';

async function main(): Promise<void> {
  await writeFile(new URL(`../../${TOKENS_CSS_PATH}`, import.meta.url), tokensCss());
  process.stdout.write(`wrote ${TOKENS_CSS_PATH}\n`);
}

if (import.meta.main) {
  // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
  await main();
}
