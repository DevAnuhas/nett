/**
 * Generates the synthetic scenarios into packages/core/test/fixtures/scenarios/ (deterministic).
 * Run: bun scripts/gen-scenarios.ts
 * Every statement is parsed back with the real plug-ins and self-checked before anything is
 * written; generation fails loudly if the fixtures and the parsers disagree.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SCENARIOS_DIR, generateScenarios } from './lib/scenarios/build.ts';

/** Runs the repository formatter on the generated files (it owns JSON/Markdown layout). */
async function format(dir: string, cwd: string): Promise<void> {
  const child = spawn('bunx', ['oxfmt', dir], { cwd, stdio: 'inherit' });
  const exited: unknown = await once(child, 'exit');
  const code: unknown = Array.isArray(exited) ? exited.at(0) : exited;
  if (code !== 0) throw new Error(`oxfmt exited with ${String(code)}`);
}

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
  await format(outDir, root);

  const summary = scenarios.map(({ sliced, expected }) => {
    const rows = expected.statements.map((s) => `${s.file} ${s.rowCount} rows`).join(', ');
    const questions = expected.questions === null ? 'n/a' : String(expected.questions.length);
    return `${sliced.def.name}: ${rows}; sms ${expected.sms?.count ?? 0}; questions ${questions}`;
  });
  process.stdout.write(`${[...summary, `wrote ${files.length} files to ${SCENARIOS_DIR}`].join('\n')}\n`);
}

// oxlint-disable-next-line node/no-top-level-await -- a standalone Bun entry point, never require()d; unicorn/prefer-top-level-await asks for exactly this
await main();
