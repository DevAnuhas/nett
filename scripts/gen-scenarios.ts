/**
 * Generates the synthetic scenarios into packages/core/test/fixtures/scenarios/ (deterministic).
 * Run: bun scripts/gen-scenarios.ts
 *      bun scripts/gen-scenarios.ts --anchor 2027-03-14 --out /tmp/demo   (demo-3-months moved to end
 *      on that day, written to <out>; the committed fixtures are not touched)
 * Every statement is parsed back with the real plug-ins and self-checked before anything is
 * written; generation fails loudly if the fixtures and the parsers disagree.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  SCENARIOS_DIR,
  anchoredDemoFiles,
  generateAnchoredDemo,
  generateScenarios,
} from './lib/scenarios/build.ts';
import type { GeneratedFile } from './lib/scenarios/build.ts';

/** Runs the repository formatter on the generated files (it owns JSON/Markdown layout). */
async function format(dir: string, cwd: string): Promise<void> {
  const child = spawn('bunx', ['oxfmt', dir], { cwd, stdio: 'inherit' });
  const exited: unknown = await once(child, 'exit');
  const code: unknown = Array.isArray(exited) ? exited.at(0) : exited;
  if (code !== 0) throw new Error(`oxfmt exited with ${String(code)}`);
}

async function writeFiles(outDir: string, files: readonly GeneratedFile[]): Promise<void> {
  await Promise.all(
    files.map(async (file) => {
      const target = path.join(outDir, file.path);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, file.content);
    }),
  );
}

/** --anchor <YYYY-MM-DD> --out <dir>: the demo scenario ending on that day, for inspection. */
async function anchored(anchor: string, out: string): Promise<void> {
  const demo = generateAnchoredDemo(anchor);
  const outDir = path.resolve(out);
  await writeFiles(outDir, anchoredDemoFiles(demo));
  process.stdout.write(
    `demo-3-months ${demo.firstDay} to ${demo.lastDay} (moved ${demo.offsetDays} days) -> ${outDir}\n`,
  );
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { anchor: { type: 'string' }, out: { type: 'string' } } });
  if (values.anchor !== undefined || values.out !== undefined) {
    if (values.anchor === undefined || values.out === undefined) {
      throw new Error('--anchor and --out go together');
    }
    await anchored(values.anchor, values.out);
    return;
  }
  const root = path.resolve(import.meta.dirname, '..');
  const outDir = path.join(root, SCENARIOS_DIR);
  const { scenarios, files } = generateScenarios();

  await rm(outDir, { recursive: true, force: true });
  await writeFiles(outDir, files);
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
