/**
 * Vitest global setup for the apps/mcp DB tests: builds the app and its parity build (test/app)
 * with xmcp for Vercel, as Vercel builds the app, so the tests run against what deploys.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- runs xmcp's compiler, as Vercel's build does
import { spawn } from 'node:child_process';
// oxlint-disable-next-line import/no-nodejs-modules -- runs xmcp's compiler, as Vercel's build does
import { once } from 'node:events';
// oxlint-disable-next-line import/no-nodejs-modules -- runs xmcp's compiler, as Vercel's build does
import { fileURLToPath } from 'node:url';
import { APP_DIR, PARITY_APP_DIR } from './built-app.ts';

const XMCP = fileURLToPath(new URL('node_modules/xmcp/dist/cli.js', APP_DIR));

async function build(appDir: URL): Promise<void> {
  const child = spawn(process.execPath, [XMCP, 'build', '--vercel'], {
    cwd: fileURLToPath(appDir),
    env: { ...process.env, XMCP_TELEMETRY_DISABLED: 'true' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output: string[] = [];
  child.stdout.on('data', (chunk: Buffer) => {
    output.push(chunk.toString('utf8'));
  });
  child.stderr.on('data', (chunk: Buffer) => {
    output.push(chunk.toString('utf8'));
  });
  await once(child, 'exit');
  if (child.exitCode !== 0) {
    throw new Error(`xmcp build failed in ${fileURLToPath(appDir)}\n${output.join('')}`);
  }
}

export default async function setup(): Promise<void> {
  await build(APP_DIR);
  await build(PARITY_APP_DIR);
}
