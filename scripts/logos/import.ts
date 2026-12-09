/**
 * Imports one institution logo into apps/web/public/institutions/ (UI run 5, D-050, D-130).
 *
 *   bun scripts/logos/import.ts <code> <downloaded file>
 *
 * The download is untrusted: fetch it into its own fresh temp directory first and record its
 * source URL and date in docs/brand-sources.md.
 * - SVG: optimised with svgo (pinned, scripts/logos/svgo.config.mjs), then refused if svgProblems finds
 *   anything that can run, load or embed, or if it cannot scale.
 * - PNG / JPEG / WebP: rasterLogo (scripts/logos/raster.ts) refuses anything not square and at
 *   least 180 px, and stores a PNG of its own side capped at 256 px, converted here with sips.
 * Renders only through <img>, never inline.
 */
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { institutionByCode } from '../../packages/core/src/institutions.ts';
import { svgProblems } from '../../apps/web/src/lib/institutions/svg-safety.ts';
import { run } from '../shortcut/run.ts';
import { rasterLogo } from './raster.ts';
import type { RasterConverter } from './raster.ts';

const SVGO = 'svgo@4.0.0';
const OUT_DIR = new URL('../../apps/web/public/institutions/', import.meta.url).pathname;
const CONFIG = new URL('svgo.config.mjs', import.meta.url).pathname;

async function importSvg(code: string, source: string): Promise<string> {
  const work = await mkdtemp(path.join(tmpdir(), 'nett-logo-'));
  const optimised = path.join(work, `${code}.svg`);
  await run('bunx', [SVGO, '--config', CONFIG, '--input', source, '--output', optimised]);
  const text = await readFile(optimised, 'utf8');
  const problems = svgProblems(text);
  if (problems.length > 0) throw new Error(`refused ${source}: ${problems.join('; ')}`);
  const out = path.join(OUT_DIR, `${code}.svg`);
  await writeFile(out, text.endsWith('\n') ? text : `${text}\n`);
  return out;
}

/** sips, through files in a fresh temp directory (it reads every format; it keeps metadata). */
function sips(work: string): RasterConverter {
  return {
    toPng: async (source) => {
      const [input, output] = [path.join(work, 'source'), path.join(work, 'full.png')];
      await writeFile(input, source);
      await run('sips', ['-s', 'format', 'png', input, '--out', output]);
      return new Uint8Array(await readFile(output));
    },
    scale: async (png, side) => {
      const [input, output] = [path.join(work, 'full.png'), path.join(work, 'scaled.png')];
      await writeFile(input, png);
      await run('sips', ['-Z', String(side), input, '--out', output]);
      return new Uint8Array(await readFile(output));
    },
  };
}

async function importRaster(code: string, source: string): Promise<string> {
  const work = await mkdtemp(path.join(tmpdir(), 'nett-logo-'));
  const picture = await rasterLogo(new Uint8Array(await readFile(source)), sips(work)).catch(
    (error: unknown) => {
      const why = error instanceof Error ? error.message : String(error);
      throw new Error(`refused ${source}: ${why}`, { cause: error });
    },
  );
  const out = path.join(OUT_DIR, `${code}.png`);
  await writeFile(out, picture);
  return out;
}

async function main(): Promise<void> {
  const [code = '', source = ''] = process.argv.slice(2);
  if (institutionByCode(code) === null) throw new Error(`unknown institution code: ${code}`);
  if (source === '') throw new Error('usage: bun scripts/logos/import.ts <code> <downloaded file>');
  const isSvg = path.extname(source).toLowerCase() === '.svg';
  const out = isSvg ? await importSvg(code, source) : await importRaster(code, source);
  const written = await stat(out);
  process.stdout.write(`${out} (${written.size} bytes)\n`);
}

// oxlint-disable-next-line node/no-top-level-await -- a bun entrypoint script; nothing ever require()s it
await main();
