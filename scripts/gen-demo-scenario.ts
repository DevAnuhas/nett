/**
 * Writes packages/server/src/platform/demo-scenario.gen.json from the generated `demo-3-months`
 * scenario, so the nightly demo reset (web app, edge-agnostic) can replay it without file access.
 * Statements are base64. Re-run after `bun scripts/gen-scenarios.ts`; a test fails when stale.
 * Usage: bun run gen:demo-scenario
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadScenario } from './lib/demo/scenario.ts';

const SCENARIO_DIR = path.join(
  import.meta.dirname,
  '..',
  'packages/core/test/fixtures/scenarios/demo-3-months',
);
const OUT = path.join(import.meta.dirname, '..', 'packages/server/src/platform/demo-scenario.gen.json');

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCodePoint(b);
  return btoa(binary);
}

export async function demoScenarioJson(dir = SCENARIO_DIR): Promise<string> {
  const scenario = await loadScenario(dir);
  const data = {
    sms: scenario.sms,
    statements: scenario.statements.map((s) => ({
      fileName: s.fileName,
      mimeType: s.mimeType,
      base64: base64(s.bytes),
    })),
    answers: scenario.answers,
  };
  return `${JSON.stringify(data, null, 1)}\n`;
}

if (import.meta.main) {
  // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
  await writeFile(OUT, await demoScenarioJson());
  process.stdout.write(`wrote ${path.relative(process.cwd(), OUT)}\n`);
}
