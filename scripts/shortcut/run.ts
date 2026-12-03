/** Runs a command and returns its stdout; rejects with its stderr when it exits non-zero. */
import { spawn } from 'node:child_process';
import { once } from 'node:events';

export async function run(command: string, args: readonly string[]): Promise<string> {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  child.stdout.on('data', (chunk: Buffer) => {
    out.push(chunk);
  });
  child.stderr.on('data', (chunk: Buffer) => {
    err.push(chunk);
  });
  const closed: unknown = await once(child, 'close');
  const code: unknown = Array.isArray(closed) ? closed.at(0) : closed;
  if (code !== 0) {
    throw new Error(`${command} exited with ${String(code)}: ${Buffer.concat(err).toString('utf8').trim()}`);
  }
  return Buffer.concat(out).toString('utf8');
}
