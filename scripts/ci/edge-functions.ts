/**
 * Fails when an Edge Function could miss a step (scripts/lib/functions.ts functionProblems): every
 * function config.jsonc lists has its source and its bundle as entry point, every function's
 * source is listed, and the scripts that act on every function read the list instead of naming
 * the functions by hand. Without it a new function is served from a bundle nobody built.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { edgeFunctions, functionProblems } from '../lib/functions.ts';
import { parseJsonc } from '../lib/jsonc.ts';

const ROOT = new URL('../../', import.meta.url);

/** The scripts that act on every function. */
const CONSUMERS = ['scripts/bundle-functions.sh', 'scripts/ci/synthetic-journeys.sh'] as const;
/** The package.json scripts that act on every function. */
const PACKAGE_SCRIPTS = ['check:functions', 'deploy:functions'] as const;

async function hasIndex(dir: string): Promise<boolean> {
  try {
    const index = await stat(new URL(`supabase/functions/${dir}/index.ts`, ROOT));
    return index.isFile();
  } catch {
    return false;
  }
}

/** Every shell and TypeScript script under scripts/, with its text. */
async function everyScript(): Promise<{ path: string; text: string }[]> {
  const files = await readdir(new URL('scripts/', ROOT), { recursive: true, encoding: 'utf8' });
  const paths = files.filter((f) => /\.(?:sh|ts)$/u.test(f)).map((f) => `scripts/${f.replaceAll('\\', '/')}`);
  return Promise.all(
    paths.map(async (path) => ({ path, text: await readFile(new URL(path, ROOT), 'utf8') })),
  );
}

async function main(): Promise<number> {
  const config = parseJsonc(await readFile(new URL('supabase/config.jsonc', ROOT), 'utf8'));
  const entries = await readdir(new URL('supabase/functions/', ROOT), { withFileTypes: true });
  const dirs = entries.filter((e) => e.isDirectory()).map((e) => e.name);
  const withIndex = await Promise.all(dirs.map(async (d) => ((await hasIndex(d)) ? d : null)));
  const pkg: unknown = JSON.parse(await readFile(new URL('package.json', ROOT), 'utf8'));
  const scripts: unknown = typeof pkg === 'object' && pkg !== null ? Reflect.get(pkg, 'scripts') : null;
  const consumers = [
    ...(await Promise.all(
      CONSUMERS.map(async (path) => ({ path, text: await readFile(new URL(path, ROOT), 'utf8') })),
    )),
    ...PACKAGE_SCRIPTS.map((name) => {
      const text: unknown = typeof scripts === 'object' && scripts !== null ? Reflect.get(scripts, name) : '';
      return { path: `package.json ${name}`, text: typeof text === 'string' ? text : '' };
    }),
  ];
  const problems = functionProblems({
    functions: edgeFunctions(config),
    sources: withIndex.filter((d): d is string => d !== null),
    consumers,
    scripts: await everyScript(),
  });
  for (const problem of problems) process.stderr.write(`${problem}\n`);
  if (problems.length > 0) return 1;
  process.stdout.write('every Edge Function is listed, bundled, checked and deployed from one list\n');
  return 0;
}

// oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
process.exitCode = await main();
