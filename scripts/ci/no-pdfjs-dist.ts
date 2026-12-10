/**
 * Fails when pdfjs-dist is installed (D-135, docs/learned-formats.md §7.1): with it present, unpdf
 * switches to that package's fonts and decoders, so the PDF reader could cut different cells in
 * Node and Deno. Its name may appear as unpdf's optional peer; an installed package has its own
 * entry in bun.lock's packages (Node) and in the functions' deno.lock (Deno).
 */
import { readFile } from 'node:fs/promises';

const LOCKS = [
  { path: '../../bun.lock', installed: /^\s*"pdfjs-dist": \["pdfjs-dist@/mu },
  { path: '../../supabase/functions/deno.lock', installed: /"(?:npm:)?pdfjs-dist@/u },
] as const;

async function main(): Promise<number> {
  const found = [];
  for (const lock of LOCKS) {
    // oxlint-disable-next-line no-await-in-loop -- two small files, read in order for the message
    const text = await readFile(new URL(lock.path, import.meta.url), 'utf8');
    if (lock.installed.test(text)) found.push(lock.path.replace('../../', ''));
  }
  if (found.length > 0) {
    process.stderr.write(
      `pdfjs-dist is installed (${found.join(', ')}): remove it; unpdf must use its own serverless PDF.js build.\n`,
    );
    return 1;
  }
  process.stdout.write('pdfjs-dist is not installed\n');
  return 0;
}

// oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
process.exitCode = await main();
