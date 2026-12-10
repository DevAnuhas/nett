/**
 * Exports core's INSTITUTIONS in the shape of `GET /v1/institutions` (`{ institutions:
 * InstitutionView[] }`, docs/ios/ARCHITECTURE.md §4.3), for NettKit's tests: the Swift port in
 * `SampleData.institutions` must equal it, so the mock never drifts from core.
 *
 * Without `support`: every bank, card and wallet gets the same features, so the app shows no
 * support level and reads none (owner, 9 Dec 2026). The server still sends it for installed builds
 * until it retires it; NettKit decodes the field when present and never needs it.
 *
 * Run: bun apps/ios/scripts/export-institutions.ts           (writes the fixture)
 *      bun apps/ios/scripts/export-institutions.ts --check   (exits 1 when the fixture drifted)
 */
// oxlint-disable-next-line import/no-nodejs-modules -- a Bun build script, never shipped (as root scripts/**)
import { readFile, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { INSTITUTIONS } from '../../../packages/core/src/institutions.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const TARGET = path.join(ROOT, 'apps/ios/NettKit/Tests/NettKitTests/Fixtures/models/institutions.json');

function buildExport(): { institutions: object[] } {
  return {
    institutions: INSTITUTIONS.map((institution) => ({
      code: institution.code,
      name: institution.name,
      shortCode: institution.shortCode,
      kind: institution.kind,
      aliases: [...institution.aliases],
      logo: institution.logo,
    })),
  };
}

async function main(): Promise<void> {
  const fresh = buildExport();
  if (process.argv.includes('--check')) {
    const onDisk: unknown = JSON.parse(await readFile(TARGET, 'utf8').catch(() => 'null'));
    if (JSON.stringify(onDisk) !== JSON.stringify(fresh)) {
      process.stderr.write(
        'export-institutions: Fixtures/models/institutions.json drifted from institutions.ts.\n' +
          'Run: bun apps/ios/scripts/export-institutions.ts (then update SampleData.institutions)\n',
      );
      process.exitCode = 1;
      return;
    }
    process.stdout.write(`export-institutions: ${fresh.institutions.length} institutions match core\n`);
    return;
  }
  await writeFile(TARGET, `${JSON.stringify(fresh, null, 2)}\n`);
  process.stdout.write(
    `export-institutions: wrote ${fresh.institutions.length} to ${path.relative(ROOT, TARGET)}\n`,
  );
}

// oxlint-disable-next-line node/no-top-level-await -- a standalone Bun entry point, never require()d
await main();
