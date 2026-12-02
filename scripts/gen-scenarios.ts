/**
 * Generates the synthetic scenarios into packages/core/test/fixtures/scenarios/ (deterministic).
 * Run: bun scripts/gen-scenarios.ts
 * Every statement is parsed back with the real plug-ins and self-checked before anything is
 * written; generation fails loudly if the fixtures and the parsers disagree.
 */
import { execFile } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { SCENARIOS_DIR, generateScenarios } from './lib/scenarios/build.ts';

const run = promisify(execFile);

async function main(): Promise<void> {
  const root = path.resolve(import.meta.dirname, '..');
  const outDir = path.join(root, SCENARIOS_DIR);
  const { scenarios, files } = generateScenarios();

  await rm(outDir, { recursive: true, force: true });
  await Promise.all(
    files.map(async (file) => {
      const target = path.join(outDir, file.path);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, file.content);
    }),
  );
  // The repository formatter owns JSON/Markdown layout; format what we wrote so fmt:check stays green.
  await run('bunx', ['oxfmt', outDir], { cwd: root });

  const summary = scenarios.map(({ sliced, expected }) => {
    const rows = expected.statements.map((s) => `${s.file} ${s.rowCount} rows`).join(', ');
    const questions = expected.questions === null ? 'n/a' : String(expected.questions.length);
    return `${sliced.def.name}: ${rows}; sms ${expected.sms?.count ?? 0}; questions ${questions}`;
  });
  process.stdout.write(`${[...summary, `wrote ${files.length} files to ${SCENARIOS_DIR}`].join('\n')}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exitCode = 1;
});
