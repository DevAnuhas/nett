/**
 * The Edge Functions' one list (scripts/lib/functions.ts): config.jsonc's `functions` is read as
 * the list, and the guard fails when a listed function lacks its source or its bundle entry point,
 * a function's source isn't listed, or a script that acts on every function doesn't read the list
 * or names functions by hand (how `statement-files` was served from a bundle nobody built).
 */
import { describe, expect, it } from 'vitest';
import { bundleOf, edgeFunctions, functionProblems, LIST_SCRIPT } from '../../../../scripts/lib/functions.ts';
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
