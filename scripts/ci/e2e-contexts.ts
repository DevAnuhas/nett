/**
 * Browser contexts in the journeys (D-116). Every browser a journey opens beyond its own `page`
 * comes from the `otherBrowser` fixture, which closes it when the test ends, passed or failed. A
 * context opened with `newContext()` and left open stays in the worker's browser, and Playwright
 * traces it again at the start of every later test; the mobile (WebKit) worker slowed until a
 * journey ran out of time. packages/core/test/scripts/e2e-browser-contexts.test.ts holds the
 * journeys to it.
 */
import type { RepoSource } from './e2e-settings.ts';

/** The one file allowed to open a context: the fixture that closes what it opens. */
export const CONTEXT_OWNER = 'e2e/support/fixtures.ts';

const OPENS_CONTEXT = /\.newContext\(/u;

/** Each line that opens a context outside the fixture, as `path:line`. */
export function contextsOpenedOutsideOwner(sources: readonly RepoSource[]): string[] {
  return sources
    .filter((source) => source.path !== CONTEXT_OWNER)
    .flatMap((source) =>
      source.text
        .split('\n')
        .flatMap((line, index) => (OPENS_CONTEXT.test(line) ? [`${source.path}:${index + 1}`] : [])),
    );
}
