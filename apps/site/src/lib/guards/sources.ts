/**
 * The website's own source, for the tests that hold all of it to a rule. Read through the test
 * runner's bundler, so these helpers are for tests only.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- reads the stylesheets from disk; tests run in Node
import { readFile, readdir } from 'node:fs/promises';

/** Every component and page (tests excluded: they may name what the rules forbid). */
export const TSX_SOURCES: Record<string, string> = import.meta.glob(
  ['/apps/site/src/**/*.{tsx,jsx}', '!**/*.test.{tsx,jsx}'],
  { query: '?raw', import: 'default', eager: true },
);

/** Every module that is not a component (tests excluded). */
export const TS_SOURCES: Record<string, string> = import.meta.glob(
  ['/apps/site/src/**/*.ts', '!**/*.test.ts', '!**/*.d.ts'],
  { query: '?raw', import: 'default', eager: true },
);

const SRC = new URL('../../', import.meta.url);

/**
 * Every stylesheet the website writes by hand: all of them but the generated tokens. Read from disk,
 * because the test runner's own CSS handling empties a stylesheet import.
 */
export async function cssSources(): Promise<Record<string, string>> {
  const names = await readdir(SRC, { recursive: true });
  const files = names.filter((name) => name.endsWith('.css') && name !== 'styles/tokens.css');
  const entries = await Promise.all(
    files.map(async (file) => [file, await readFile(new URL(file, SRC), 'utf8')] as const),
  );
  return Object.fromEntries(entries);
}

/** "path:line text" for every line of every source that matches, comments left in. */
export function linesMatching(sources: Record<string, string>, pattern: RegExp): string[] {
  return Object.entries(sources).flatMap(([file, text]) =>
    text
      .split('\n')
      .map((line, index) => ({ line, at: `${file}:${index + 1}` }))
      .filter(({ line }) => pattern.test(line))
      .map(({ line, at }) => `${at} ${line.trim()}`),
  );
}
