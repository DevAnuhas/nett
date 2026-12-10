/**
 * `exportVectors` (scripts/lib/vectors-export.ts): the write-or-check step both shared-vectors export
 * scripts run, against a throwaway file.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- a throwaway directory for the vectors file
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { tmpdir } from 'node:os';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportVectors } from '../../../../scripts/lib/vectors-export.ts';
import type { Output, VectorsExport } from '../../../../scripts/lib/vectors-export.ts';

interface Captured extends Output {
  said: string[];
}

function captured(): Captured {
  const said: string[] = [];
  return {
    said,
    out: (text) => {
      said.push(`out: ${text}`);
    },
    err: (text) => {
      said.push(`err: ${text}`);
    },
  };
}

describe('exportVectors', () => {
  let dir = '';
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'nett-vectors-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const spec = (name: string, text: string): VectorsExport => ({
    script: 'export-sample-vectors',
    file: path.join(dir, name),
    text,
    count: 2,
    pins: 'sampleFunction',
  });

  it('writes the file and says how many vectors', async () => {
    const output = captured();
    await expect(exportVectors(spec('written.json', '{"vectors":[1,2]}\n'), [], output)).resolves.toBe(0);
    await expect(readFile(path.join(dir, 'written.json'), 'utf8')).resolves.toBe('{"vectors":[1,2]}\n');
    expect(output.said).toStrictEqual([
      expect.stringMatching(/^out: export-sample-vectors: wrote 2 vectors to /u),
    ]);
  });

  it('with --check, passes a file that matches and writes nothing', async () => {
    await writeFile(path.join(dir, 'same.json'), 'same\n');
    const output = captured();
    await expect(exportVectors(spec('same.json', 'same\n'), ['--check'], output)).resolves.toBe(0);
    expect(output.said).toStrictEqual(['out: export-sample-vectors: 2 vectors match sampleFunction\n']);
  });

  it('with --check, fails a file that drifted, says how to fix it and leaves it as it is', async () => {
    await writeFile(path.join(dir, 'old.json'), 'old\n');
    const output = captured();
    await expect(exportVectors(spec('old.json', 'new\n'), ['--check'], output)).resolves.toBe(1);
    await expect(readFile(path.join(dir, 'old.json'), 'utf8')).resolves.toBe('old\n');
    expect(output.said).toStrictEqual([
      expect.stringMatching(
        /^err: export-sample-vectors: .*old\.json drifted from sampleFunction\.\nRun: bun scripts\/export-sample-vectors\.ts\n$/u,
      ),
    ]);
  });

  it('with --check, fails when there is no file at all', async () => {
    const output = captured();
    await expect(exportVectors(spec('missing.json', 'text\n'), ['--check'], output)).resolves.toBe(1);
    expect(output.said).toStrictEqual([expect.stringContaining('missing.json drifted from sampleFunction')]);
  });
});
