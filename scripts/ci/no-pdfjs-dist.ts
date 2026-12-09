/**
 * Fails when pdfjs-dist is installed (D-135, docs/learned-formats.md §7.1): with it present, unpdf
 * in Node switches to that package's fonts and decoders, so the PDF reader could cut different
 * cells in Node and Deno. Its name may appear as unpdf's optional peer; an installed package has
 * its own entry in bun.lock's packages.
 */
import { readFile } from 'node:fs/promises';

async function main(): Promise<number> {
  const lock = await readFile(new URL('../../bun.lock', import.meta.url), 'utf8');
  if (/^\s*"pdfjs-dist": \["pdfjs-dist@/mu.test(lock)) {
    process.stderr.write(
      'pdfjs-dist is installed: remove it; unpdf must use its own serverless PDF.js build.\n',
    );
    return 1;
  }
  process.stdout.write('pdfjs-dist is not installed\n');
  return 0;
}

// oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
process.exitCode = await main();
