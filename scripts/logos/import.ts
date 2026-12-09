/**
 * Imports one institution logo into apps/web/public/institutions/ (UI run 5, D-050, D-130).
 *
 *   bun scripts/logos/import.ts <code> <downloaded file>
 *
 * The download is untrusted: fetch it into its own fresh temp directory first and record its
 * source URL and date in docs/brand-sources.md.
 * - SVG: optimised with svgo (pinned, scripts/logos/svgo.config.mjs), then refused if svgProblems finds
 *   anything that can run, load or embed, or if it cannot scale.
 * - PNG / JPEG / WebP: refused unless square and at least 180 px (logoRasterSide), then converted
 *   with sips to a PNG of its own side capped at 256 px (the iPhone's 32 pt tile at 3x needs 96).
 *   sips keeps the source's metadata (EXIF, XMP), so only the picture chunks are kept, then the
 *   file is refused if pngProblems finds anything else.
 * Renders only through <img>, never inline.
 */
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { institutionByCode } from '../../packages/core/src/institutions.ts';
import {
  logoRasterSide,
  pngProblems,
  pngSize,
  stripPngMetadata,
} from '../../apps/web/src/lib/institutions/png-safety.ts';
import { svgProblems } from '../../apps/web/src/lib/institutions/svg-safety.ts';
import { run } from '../shortcut/run.ts';

const SVGO = 'svgo@4.0.0';
const OUT_DIR = new URL('../../apps/web/public/institutions/', import.meta.url).pathname;
const CONFIG = new URL('svgo.config.mjs', import.meta.url).pathname;

/** First bytes (decimal) of the raster formats we accept; anything else is refused before sips sees it. */
const MAGIC: readonly (readonly [string, readonly number[]])[] = [
  ['png', [137, 80, 78, 71]], // \x89 P N G
  ['jpeg', [255, 216, 255]],
  ['webp', [82, 73, 70, 70]], // R I F F
];

function rasterKind(bytes: Uint8Array): string | null {
  return MAGIC.find(([, magic]) => magic.every((b, i) => bytes[i] === b))?.[0] ?? null;
}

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

async function importRaster(code: string, source: string): Promise<string> {
  const kind = rasterKind(new Uint8Array(await readFile(source)));
  if (kind === null) throw new Error(`refused ${source}: not a PNG, JPEG or WebP file`);
  const work = await mkdtemp(path.join(tmpdir(), 'nett-logo-'));
  // Full size first, to read the source's real pixels (sips reads every format; the header is PNG's).
  const full = path.join(work, 'full.png');
  await run('sips', ['-s', 'format', 'png', source, '--out', full]);
  const size = pngSize(new Uint8Array(await readFile(full)));
  if (size === null) throw new Error(`refused ${source}: sips did not make a PNG of it`);
  const target = logoRasterSide(size.width, size.height);
  if ('problem' in target) throw new Error(`refused ${source}: ${target.problem}`);
  const converted = path.join(work, `${code}.png`);
  await run('sips', ['-Z', String(target.side), full, '--out', converted]);
  const picture = stripPngMetadata(new Uint8Array(await readFile(converted)));
  const problems = pngProblems(picture);
  if (problems.length > 0) throw new Error(`refused ${source}: ${problems.join('; ')}`);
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
