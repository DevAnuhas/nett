/**
 * The one main() of every shared-vectors export script (export-sender-vectors.ts,
 * export-onboarding-vectors.ts): write the vectors file, or with `--check` say whether the committed
 * one drifted from what the script renders. The script renders the text from vectors it has already
 * checked; this only compares and writes.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- a Bun build script, never shipped
import { readFile, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');

export interface VectorsExport {
  /** The script's file name without `.ts`, which starts every message: 'export-sender-vectors'. */
  script: string;
  /** The vectors file's absolute path. */
  file: string;
  /** The file's full text. */
  text: string;
  /** How many vectors it holds. */
  count: number;
  /** What the vectors pin, named in messages: 'normalizeSender'. */
  pins: string;
}

export interface Output {
  out: (text: string) => void;
  err: (text: string) => void;
}

const PROCESS_OUTPUT: Output = {
  out: (text) => {
    process.stdout.write(text);
  },
  err: (text) => {
    process.stderr.write(text);
  },
};

/**
 * Writes `spec.text` to `spec.file`; with `--check` in `args`, writes nothing and answers 1 when the
 * file on disk differs or is missing. Answers the exit code.
 */
export async function exportVectors(
  spec: VectorsExport,
  args: readonly string[],
  output: Output = PROCESS_OUTPUT,
): Promise<number> {
  const where = path.relative(ROOT, spec.file);
  if (args.includes('--check')) {
    const onDisk = await readFile(spec.file, 'utf8').catch(() => null);
    if (onDisk !== spec.text) {
      output.err(`${spec.script}: ${where} drifted from ${spec.pins}.\nRun: bun scripts/${spec.script}.ts\n`);
      return 1;
    }
    output.out(`${spec.script}: ${spec.count} vectors match ${spec.pins}\n`);
    return 0;
  }
  await writeFile(spec.file, spec.text);
  output.out(`${spec.script}: wrote ${spec.count} vectors to ${where}\n`);
  return 0;
}
