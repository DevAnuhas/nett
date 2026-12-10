/**
 * The iPhone UI job's simulator setup (scripts/ci/ios-simulators.py), run against a stand-in for
 * `xcrun simctl`: it picks the wanted phone on the newest runtime that has it, boots it, and gives
 * every call a time limit, so a simulator that never answers fails the step with what it was doing
 * instead of holding the job (review of #117, 10 Dec 2026).
 */
// oxlint-disable-next-line import/no-nodejs-modules -- runs the script in a child process, as the workflow does
import { spawnSync } from 'node:child_process';
// oxlint-disable-next-line import/no-nodejs-modules -- a stand-in tool in a throwaway folder
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { tmpdir } from 'node:os';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = decodeURIComponent(
  new URL('../../../../scripts/ci/ios-simulators.py', import.meta.url).pathname,
);

/** One iOS runtime with the 390 pt phone and the SE, as `simctl list runtimes -j` lists it. */
const RUNTIMES = JSON.stringify({
  runtimes: [
    {
      platform: 'iOS',
      isAvailable: true,
      version: '27.2',
      name: 'iOS 27.2',
      identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-27-2',
      supportedDeviceTypes: [
        { name: 'iPhone 16e', productFamily: 'iPhone', identifier: 'type.iphone-16e' },
        { name: 'iPhone SE (3rd generation)', productFamily: 'iPhone', identifier: 'type.iphone-se-3' },
      ],
    },
  ],
});

/** `xcrun simctl`: lists the runtime, creates SIM-NEW, and hangs on the call `STUB_HANG` names. */
const XCRUN = `#!/bin/bash
echo "xcrun $*" >> "$STUB_LOG"
[ "$1" = simctl ] || exit 64
shift
[ "$1" = "\${STUB_HANG:-}" ] && exec /bin/sleep 30
case "$1" in
  list) cat "$STUB_RUNTIMES" ;;
  create) echo SIM-NEW ;;
  boot | bootstatus | status_bar) ;;
  *) exit 64 ;;
esac
`;

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
  log: string;
}

async function runSetup(args: readonly string[], env: Record<string, string> = {}): Promise<Run> {
  const root = await mkdtemp(path.join(tmpdir(), 'nett-ios-simulators-'));
  try {
    const bin = path.join(root, 'bin');
    await mkdir(bin);
    await writeFile(path.join(bin, 'xcrun'), XCRUN);
    await chmod(path.join(bin, 'xcrun'), 0o755);
    const runtimes = path.join(root, 'runtimes.json');
    await writeFile(runtimes, RUNTIMES);
    const log = path.join(root, 'calls.log');
    await writeFile(log, '');
    // oxlint-disable-next-line node/no-sync -- one short child process per test; its exit code and output are the point
    const result = spawnSync('python3', [SCRIPT, ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        STUB_LOG: log,
        STUB_RUNTIMES: runtimes,
        NETT_SIM_CALL_SECONDS: '1',
        NETT_SIM_BOOT_SECONDS: '1',
        ...env,
      },
    });
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      log: await readFile(log, 'utf8'),
    };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe('the simulator setup', () => {
  it('creates and boots the 390 pt phone, and prints its id for the job', async () => {
    const run = await runSetup(['regular']);
    expect({ status: run.status, stdout: run.stdout }).toStrictEqual({ status: 0, stdout: 'udid=SIM-NEW\n' });
    const calls = run.log.split('\n').filter(Boolean);
    expect(calls).toStrictEqual(
      expect.arrayContaining([
        expect.stringMatching(/^xcrun simctl create Nett regular type\.iphone-16e /u),
        'xcrun simctl boot SIM-NEW',
        'xcrun simctl bootstatus SIM-NEW -b',
      ]),
    );
  });

  it('stops when the boot never answers, saying which call it was', async () => {
    const started = Date.now();
    const run = await runSetup(['small'], { STUB_HANG: 'boot' });
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain('::error::simctl boot SIM-NEW gave no answer in 1s');
    expect(run.stdout).toBe('');
  });

  it('stops when listing the runtimes never answers', async () => {
    const run = await runSetup(['regular'], { STUB_HANG: 'list' });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain('::error::simctl list runtimes gave no answer in 1s');
  });

  it('refuses a phone it does not know', async () => {
    const run = await runSetup(['tablet']);
    expect({ status: run.status, calls: run.log }).toStrictEqual({ status: 1, calls: '' });
    expect(run.stderr).toContain('::error::Usage: ios-simulators.py <regular|small>');
  });
});
