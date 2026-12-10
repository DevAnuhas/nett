/**
 * Prints the Edge Functions `supabase/config.jsonc` lists, one per line (scripts/lib/functions.ts):
 * `--index` prints each one's `<name>/index.ts`, for `deno check` inside supabase/functions;
 * `--pdf` prints the one function that may carry PDF.js (PDF_FUNCTION).
 */
import { readFile } from 'node:fs/promises';
import { edgeFunctions, PDF_FUNCTION } from './lib/functions.ts';
import { parseJsonc } from './lib/jsonc.ts';

async function main(): Promise<number> {
  if (process.argv.includes('--pdf')) {
    process.stdout.write(`${PDF_FUNCTION}\n`);
    return 0;
  }
  const config = parseJsonc(await readFile(new URL('../supabase/config.jsonc', import.meta.url), 'utf8'));
  const names = edgeFunctions(config).map((f) => f.name);
  // An empty list would let `deno check` and the deploy act on nothing and still succeed.
  if (names.length === 0) throw new Error('config.jsonc lists no functions');
  const index = process.argv.includes('--index');
  process.stdout.write(`${names.map((n) => (index ? `${n}/index.ts` : n)).join('\n')}\n`);
  return 0;
}

// oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
process.exitCode = await main();
