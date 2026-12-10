/**
 * The byte scan's memory in Deno, the PDF function's runtime (docs/learned-formats.md §7.1): a plain
 * script, which `bun run test:deno` runs with `deno run` under a 32 MB heap. Keeping what one of
 * these dictionaries holds took hundreds of megabytes (the old scan stops Deno even at 128 MB),
 * so a scan that keeps more than it judges fails the run, while this one answers every file
 * (measured to pass at 16 MB). Not `deno test`: its own runner needs more than such a heap.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- Deno runs node:assert; no Deno-only API
import assert from 'node:assert/strict';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import process from 'node:process';
import { scanPictures } from '../../src/formats/pdf-scan.ts';
import { LONG_DICTIONARIES, LONG_SIZES } from './support/pdf-scan-cases.ts';

for (const [name, build, , verdict] of LONG_DICTIONARIES) {
  for (const size of LONG_SIZES) assert.equal(scanPictures(build(size)), verdict, `${name}, ${size} bytes`);
}
process.stdout.write('the byte scan answered every long dictionary within a 32 MB heap\n');
