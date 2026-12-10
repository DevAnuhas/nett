/**
 * The Edge Functions' one list (scripts/lib/functions.ts): config.jsonc's `functions` is read as
 * the list, and the guard fails when a listed function lacks its source or its bundle entry point,
 * a function's source isn't listed, or a script that acts on every function doesn't read the list
 * or names functions by hand (how `statement-files` was served from a bundle nobody built).
 */
import { describe, expect, it } from 'vitest';
import {
  bundleOf,
  edgeFunctions,
  FOLDER_READER,
  functionProblems,
  LIST_SCRIPT,
} from '../../../../scripts/lib/functions.ts';
import { parseJsonc } from '../../../../scripts/lib/jsonc.ts';

const CONFIG = `{
  // Comments as config.jsonc has them.
  "functions": {
    "ingest": { "verify_jwt": false, "entrypoint": "./functions/ingest/bundle.js" },
    "statement-files": { "verify_jwt": false, "entrypoint": "./functions/statement-files/bundle.js" },
  },
}`;

const READS_THE_LIST = `functions=$(bun ${LIST_SCRIPT})\nfor fn in $functions; do echo "$fn"; done\n`;

describe('edgeFunctions', () => {
  it('reads the functions config.jsonc lists, in order, with their entry points', () => {
    expect(edgeFunctions(parseJsonc(CONFIG))).toStrictEqual([
      { name: 'ingest', entrypoint: bundleOf('ingest') },
      { name: 'statement-files', entrypoint: bundleOf('statement-files') },
    ]);
  });

  it('refuses a config with no functions block or an entry point that isn’t text', () => {
    expect(() => edgeFunctions({})).toThrow('functions must be an object');
    expect(() => edgeFunctions({ functions: { ingest: { entrypoint: 7 } } })).toThrow(
      'entrypoint must be text',
    );
  });
});

describe('functionProblems', () => {
  const functions = edgeFunctions(parseJsonc(CONFIG));

  it('passes when every listed function has its source and every script reads the list', () => {
    expect(
      functionProblems({
        scripts: [],
        functions,
        sources: ['_shared', 'ingest', 'statement-files'],
        consumers: [{ path: 'scripts/bundle-functions.sh', text: READS_THE_LIST }],
      }),
    ).toStrictEqual([]);
  });

  it('passes a line that addresses one function by its route, as a readiness probe does', () => {
    const text = `${READS_THE_LIST}curl "$api/functions/v1/ingest" "$api/functions/v1/statement-files"\n`;
    expect(
      functionProblems({
        scripts: [],
        functions,
        sources: ['ingest', 'statement-files'],
        consumers: [{ path: 'journeys.sh', text }],
      }),
    ).toStrictEqual([]);
  });

  it('fails a script that names the functions by hand, as the journeys did', () => {
    const text = `functions=$(bun ${LIST_SCRIPT})\nfor name in ingest statement-files; do cp x y; done\n`;
    expect(
      functionProblems({
        scripts: [],
        functions,
        sources: ['ingest', 'statement-files'],
        consumers: [{ path: 'journeys.sh', text }],
      }),
    ).toStrictEqual([
      'journeys.sh: names functions by hand: for name in ingest statement-files; do cp x y; done',
    ]);
  });

  it('fails a script that doesn’t read the list at all', () => {
    expect(
      functionProblems({
        scripts: [],
        functions,
        sources: ['ingest', 'statement-files'],
        consumers: [{ path: 'deploy', text: 'supabase functions deploy ingest' }],
      }),
    ).toStrictEqual([`deploy: doesn't read the functions from ${LIST_SCRIPT}`]);
  });

  it('fails a TypeScript script it can’t read to its end, rather than reading on', () => {
    // A comment left open would blank the rest of the file, a folder scan after it included.
    const text = "/* open\nreaddirSync('supabase/functions');";
    expect(
      functionProblems({
        functions,
        sources: ['ingest', 'statement-files'],
        consumers: [],
        scripts: [{ path: 'scripts/list.ts', text }],
      }),
    ).toStrictEqual(['scripts/list.ts: unreadable: a comment opened on line 1 is never closed']);
  });

  it('fails a script that builds its own list by scanning the function folders', () => {
    const text = 'for entry in supabase/functions/*/index.ts; do echo "$entry"; done';
    expect(
      functionProblems({
        functions,
        sources: ['ingest', 'statement-files'],
        consumers: [],
        scripts: [{ path: 'scripts/function-names.sh', text }],
      }),
    ).toStrictEqual([
      `scripts/function-names.sh: lists the functions by scanning their folders; read ${LIST_SCRIPT}`,
    ]);
  });

  it.each([
    ['a find', 'scripts/list.sh', 'find "$root/supabase/functions" -name index.ts'],
    ['an ls', 'scripts/list.sh', 'for fn in $(ls -1 supabase/functions); do echo "$fn"; done'],
    ['an ls after a quoted #', 'scripts/list.sh', `echo "it's" ' #'; ls supabase/functions`],
    ['a cd into them, then an ls', 'scripts/list.sh', 'cd supabase/functions && ls'],
    [
      'a heredoc line with a private name',
      'scripts/list.sh',
      "node <<'JS'\nclass A { #priv = 1; list() { return readdirSync('supabase/functions'); } }\nJS",
    ],
    [
      'a directory read',
      'scripts/list.ts',
      "const dirs = await readdir(new URL('supabase/functions/', ROOT));",
    ],
    [
      'a Deno directory read',
      'scripts/list.ts',
      "for await (const entry of Deno.readDir('supabase/functions')) {}",
    ],
    ['a read of a joined path', 'scripts/list.ts', "readdirSync(join(process.cwd(), 'supabase/functions'))"],
    ['a read of a resolved path', 'scripts/list.ts', "await readdir(resolve(root(), 'supabase/functions'))"],
    ['a read after a comment', 'scripts/list.ts', "/* x */ readdirSync('supabase/functions')"],
    [
      'a read on a continued line',
      'scripts/list.ts',
      "const n = 2\n  * readdirSync('supabase/functions').length;",
    ],
    ['a glob scan', 'scripts/list.ts', "new Bun.Glob('*/index.ts').scan('supabase/functions')"],
  ])('fails a script that lists the function folders with %s', (_, path, text) => {
    expect(
      functionProblems({
        functions,
        sources: ['ingest', 'statement-files'],
        consumers: [],
        scripts: [{ path, text }],
      }),
    ).toStrictEqual([`${path}: lists the functions by scanning their folders; read ${LIST_SCRIPT}`]);
  });

  it('reads code only: a comment may mention the folders or name functions', () => {
    const shell = [
      READS_THE_LIST,
      '# Never loop over supabase/functions/* or ls supabase/functions: ingest and statement-files',
      'echo "$fn" # not find supabase/functions either',
    ].join('\n');
    const typescript = [
      '// readdir(new URL("supabase/functions/")) would miss ingest and statement-files',
      '/** Not Deno.readDir(supabase/functions), nor',
      ' * find supabase/functions, in a doc comment. */',
      "const url = 'https://example.test/x'; // ls supabase/functions",
    ].join('\n');
    expect(
      functionProblems({
        functions,
        sources: ['ingest', 'statement-files'],
        consumers: [{ path: 'scripts/bundle-functions.sh', text: shell }],
        scripts: [
          { path: 'scripts/bundle-functions.sh', text: shell },
          { path: 'scripts/lib/notes.ts', text: typescript },
        ],
      }),
    ).toStrictEqual([]);
  });

  it('lets the guard itself read the folders, to find a function the list lacks', () => {
    const text = "const entries = await readdir(new URL('supabase/functions/', ROOT));";
    expect(
      functionProblems({
        functions,
        sources: ['ingest', 'statement-files'],
        consumers: [],
        scripts: [{ path: FOLDER_READER, text }],
      }),
    ).toStrictEqual([]);
  });

  it('fails a listed function without its source or with another entry point, and a source not listed', () => {
    const wrong = [{ name: 'ingest', entrypoint: './functions/ingest/index.ts' }, ...functions.slice(1)];
    expect(
      functionProblems({ scripts: [], functions: wrong, sources: ['ingest', 'jobs'], consumers: [] }),
    ).toStrictEqual([
      `ingest: its entrypoint is ./functions/ingest/index.ts, not ${bundleOf('ingest')}`,
      'statement-files: supabase/functions/statement-files/index.ts is missing',
      'supabase/functions/jobs: not listed under functions in config.jsonc',
    ]);
  });
});
