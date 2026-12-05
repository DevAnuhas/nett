/**
 * The E2E_* settings the journeys read, and the ones the production workflow passes them
 * (.github/workflows/e2e-production.yml, D-037). A setting the workflow leaves out silently takes
 * its local default there, so packages/core/test/scripts/e2e-production-workflow.test.ts fails on
 * any gap.
 */
import { readFile, readdir } from 'node:fs/promises';

const ROOT = new URL('../../', import.meta.url);
export const PRODUCTION_WORKFLOW = '.github/workflows/e2e-production.yml';

/** Settings whose local default is right in production too: derived from another setting. */
export const DERIVED_SETTINGS: ReadonlySet<string> = new Set(['E2E_FUNCTIONS_URL']);

export async function repoText(path: string): Promise<string> {
  return readFile(new URL(path, ROOT), 'utf8');
}

/** E2E_* names read through process.env or the e2e env helper's required(). */
export function settingsReadIn(sources: readonly string[]): string[] {
  const found = sources.flatMap((source) =>
    [...source.matchAll(/(?:process\.env\.|required\(')(?<name>E2E_[A-Z0-9_]+)/gu)].map(
      (m) => m.groups?.name ?? '',
    ),
  );
  return [...new Set(found)].toSorted();
}

/** The E2E_* keys a workflow's env blocks set. */
export function settingsPassedIn(workflow: string): Set<string> {
  return new Set([...workflow.matchAll(/^\s+(?<name>E2E_[A-Z0-9_]+):/gmu)].map((m) => m.groups?.name ?? ''));
}

/** A repo file's path (from the repo root) and its text. */
export interface RepoSource {
  path: string;
  text: string;
}

/** Every TypeScript file under e2e/: the journeys and their support code. */
export async function e2eSources(): Promise<RepoSource[]> {
  const entries = await readdir(new URL('e2e/', ROOT), { recursive: true });
  const paths = entries.filter((f) => f.endsWith('.ts')).map((f) => `e2e/${f}`);
  return Promise.all(paths.map(async (path) => ({ path, text: await repoText(path) })));
}

/** What the journeys read (every TypeScript file under e2e/, and the Playwright config). */
export async function journeySettings(): Promise<string[]> {
  const [sources, config] = await Promise.all([e2eSources(), repoText('playwright.config.ts')]);
  return settingsReadIn([...sources.map((s) => s.text), config]);
}

/** Settings the journeys read that the workflow neither passes nor can derive. */
export function missingSettings(read: readonly string[], passed: ReadonlySet<string>): string[] {
  return read.filter((name) => !passed.has(name) && !DERIVED_SETTINGS.has(name));
}
