/**
 * Exports core's LEGAL_LINKS (help and the legal pages) for NettKit's tests: `LegalLinks.pages` in
 * Swift must equal it, so the app's links never drift from the web's.
 *
 * Run: bun apps/ios/scripts/export-legal-links.ts           (writes the fixture)
 *      bun apps/ios/scripts/export-legal-links.ts --check   (exits 1 when the fixture drifted)
 */
// oxlint-disable-next-line import/no-nodejs-modules -- a Bun build script, never shipped (as root scripts/**)
import { readFile, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { LEGAL_LINKS } from '../../../packages/core/src/legal-links.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const TARGET = path.join(ROOT, 'apps/ios/NettKit/Tests/NettKitTests/Fixtures/models/legal-links.json');

function buildExport(): { links: { href: string; label: string }[] } {
  return { links: LEGAL_LINKS.map((link) => ({ href: link.href, label: link.label })) };
}

async function main(): Promise<void> {
  const fresh = buildExport();
  if (process.argv.includes('--check')) {
    const onDisk: unknown = JSON.parse(await readFile(TARGET, 'utf8').catch(() => 'null'));
    if (JSON.stringify(onDisk) !== JSON.stringify(fresh)) {
      process.stderr.write(
        'export-legal-links: Fixtures/models/legal-links.json drifted from legal-links.ts.\n' +
          'Run: bun apps/ios/scripts/export-legal-links.ts (then update LegalLinks.pages)\n',
      );
      process.exitCode = 1;
      return;
    }
    process.stdout.write(`export-legal-links: ${fresh.links.length} links match core\n`);
    return;
  }
  await writeFile(TARGET, `${JSON.stringify(fresh, null, 2)}\n`);
  process.stdout.write(`export-legal-links: wrote ${fresh.links.length} to ${path.relative(ROOT, TARGET)}\n`);
}

// oxlint-disable-next-line node/no-top-level-await -- a standalone Bun entry point, never require()d
await main();
