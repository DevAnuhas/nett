/**
 * The iPhone UI job's screen tour (scripts/ci/ios-screens.sh), run against stand-ins for `xcrun
 * simctl` and `xcodebuild`: one phone per run, every variant of it captured, the interaction tests
 * in that phone's one tested variant, and a simulator that stops answering ending the run at once
 * instead of holding the job until its time limit (9 Dec 2026: a launch hung for 24 minutes).
 */
// oxlint-disable-next-line import/no-nodejs-modules -- runs the script in a child process, as the workflow does
import { spawnSync } from 'node:child_process';
// oxlint-disable-next-line import/no-nodejs-modules -- a throwaway checkout layout and stand-in tools
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { tmpdir } from 'node:os';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = decodeURIComponent(new URL('../../../../scripts/ci/ios-screens.sh', import.meta.url).pathname);

/** `xcrun simctl` as a booted simulator answers it; every call is logged. */
const XCRUN = `#!/bin/bash
echo "xcrun $*" >> "$STUB_LOG"
[ "$1" = simctl ] || exit 64
shift
case "$1" in
  get_app_container) echo "$STUB_CONTAINER" ;;
  launch)
    screen="\${@: -1}"
    # A launch that never returns: exec, so stopping this process stops the wait too.
    [ "$screen" = "\${STUB_HANG_SCREEN:-}" ] && exec /bin/sleep 30
    [ "$screen" = "\${STUB_UNREADY_SCREEN:-}" ] && exit 0
    mkdir -p "$STUB_CONTAINER/tmp" && : > "$STUB_CONTAINER/tmp/nett-preview-ready" ;;
  io) : > "\${@: -1}" ;;
  install | ui | terminate) ;;
  *) exit 64 ;;
esac
`;

/** `xcodebuild test-without-building`: logs the variant it ran in, and fails when told to. */
const XCODEBUILD = `#!/bin/bash
echo "xcodebuild $* variant=$TEST_RUNNER_NETT_SCREENSHOT_VARIANT" >> "$STUB_LOG"
[ -z "\${STUB_TESTS_FAIL:-}" ] || { echo "error: -[NettUITests.Stub testFails] : stub failure"; exit 65; }
`;

/** No waiting: the stand-in simulator is ready at once, and a test needs no settling time. */
const SLEEP = '#!/bin/bash\nexit 0\n';

/** `plutil -extract CFBundleIdentifier raw -o - <Info.plist>`: the bundle id the stand-in app carries. */
const PLUTIL = `#!/bin/bash
[ "$1 $2 $3" = "-extract CFBundleIdentifier raw" ] || exit 64
[ -n "\${STUB_BUNDLE:-}" ] || exit 1
echo "$STUB_BUNDLE"
`;

interface Run {
  status: number | null;
  output: string;
  /** Every png written, as `<variant>/<screen>.png`, sorted. */
  pngs: readonly string[];
  log: string;
  summary: string | null;
}

/** A checkout with two screens, a built app and an `.xctestrun`, and the stand-in tools on PATH. */
async function runTour(env: Record<string, string>): Promise<Run> {
  const root = await mkdtemp(path.join(tmpdir(), 'nett-ios-screens-'));
  try {
    const products = path.join(root, 'apps/ios/build/DerivedData/Build/Products');
    await mkdir(path.join(products, 'Debug-iphonesimulator/Nett.app'), { recursive: true });
    await writeFile(path.join(products, 'Nett_Nett.xctestrun'), '');
    await mkdir(path.join(root, 'apps/ios/NettUITests'), { recursive: true });
    await writeFile(path.join(root, 'apps/ios/NettUITests/screens.txt'), '# the tour\nhome\n\nplan\n');
    const bin = path.join(root, 'bin');
    await mkdir(bin);
    const tools = { xcrun: XCRUN, xcodebuild: XCODEBUILD, sleep: SLEEP, plutil: PLUTIL };
    await Promise.all(
      Object.entries(tools).map(async ([name, body]) => {
        await writeFile(path.join(bin, name), body);
        await chmod(path.join(bin, name), 0o755);
      }),
    );
    const out = path.join(root, 'out');
    const log = path.join(root, 'calls.log');
    await writeFile(log, '');
    // oxlint-disable-next-line node/no-sync -- one short child process per test; its exit code and output are the point
    const result = spawnSync('bash', [SCRIPT, out], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        STUB_LOG: log,
        STUB_CONTAINER: path.join(root, 'container'),
        STUB_BUNDLE: 'com.example.nett',
        ...env,
      },
    });
    // Nothing written at all when the script refuses to start.
    const entries = await readdir(out, { withFileTypes: true }).catch(() => []);
    const variants = entries.filter((entry) => entry.isDirectory() && entry.name !== 'results');
    const files = await Promise.all(
      variants.map(async (variant) => {
        const names = await readdir(path.join(out, variant.name));
        return names.map((file) => `${variant.name}/${file}`);
      }),
    );
    const pngs = files.flat().filter((file) => file.endsWith('.png'));
    const phone = env.PHONE ?? '';
    return {
      status: result.status,
      output: `${result.stdout}${result.stderr}`,
      pngs: pngs.toSorted(),
      log: await readFile(log, 'utf8'),
      summary: await readFile(path.join(out, `${phone}.summary`), 'utf8').catch(() => null),
    };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const everyVariant = (phone: string) =>
  ['dark-default', 'dark-largest', 'light-default', 'light-largest'].flatMap((variant) =>
    ['home.png', 'plan.png'].map((screen) => `${phone}-${variant}/${screen}`),
  );

/** The lines of the run's output that GitHub shows as errors. */
const errors = (run: Run) => run.output.split('\n').filter((line) => line.startsWith('::error::'));

/** The `xcodebuild test-without-building` calls, as the stand-in logged them. */
const testRuns = (run: Run) => run.log.split('\n').filter((line) => line.startsWith('xcodebuild'));

describe('the screen tour on one phone', () => {
  it('captures every screen in all four variants of the small phone, and tests it dark at the largest size', async () => {
    const run = await runTour({ PHONE: 'small', UDID: 'SIM-SMALL' });
    expect({ status: run.status, errors: errors(run) }).toStrictEqual({ status: 0, errors: [] });
    expect(run.pngs).toStrictEqual(everyVariant('small'));
    expect(testRuns(run)).toStrictEqual([
      expect.stringMatching(
        /^xcodebuild test-without-building .*-destination platform=iOS Simulator,id=SIM-SMALL .* variant=small-dark-largest$/u,
      ),
    ]);
    expect(run.summary?.split('\n')).toStrictEqual(
      expect.arrayContaining(['small-light-default: 2 screens', 'small-dark-largest: UI tests passed']),
    );
  });

  it('tests the 390 pt phone light at the default size, and touches no other simulator', async () => {
    const run = await runTour({ PHONE: 'regular', UDID: 'SIM-REGULAR' });
    expect(run.status).toBe(0);
    expect(run.pngs).toStrictEqual(everyVariant('regular'));
    expect(testRuns(run)).toStrictEqual([expect.stringMatching(/ variant=regular-light-default$/u)]);
    const simctl = run.log.split('\n').filter((line) => line.startsWith('xcrun simctl'));
    expect(simctl.filter((line) => !line.includes('SIM-REGULAR'))).toStrictEqual([]);
  });

  it('stops at once when the simulator stops answering, keeping what was captured', async () => {
    const started = Date.now();
    const run = await runTour({
      PHONE: 'small',
      UDID: 'SIM-SMALL',
      STUB_HANG_SCREEN: 'plan',
      NETT_SIM_CALL_SECONDS: '1',
    });
    expect(Date.now() - started).toBeLessThan(15_000);
    // The first variant's first screen was kept; nothing ran after the hang, not even the tests.
    expect({ status: run.status, pngs: run.pngs }).toStrictEqual({
      status: 3,
      pngs: ['small-light-default/home.png'],
    });
    expect(testRuns(run)).toStrictEqual([]);
    // In the summary too: the launch's own output is discarded, the reason never is.
    expect(run.summary).toContain(
      '::error::small-light-default: opening plan: the simulator stopped answering',
    );
  });

  it('reports a screen that never says it is ready, and still runs every other variant and the tests', async () => {
    const run = await runTour({ PHONE: 'small', UDID: 'SIM-SMALL', STUB_UNREADY_SCREEN: 'plan' });
    expect(run.status).toBe(1);
    expect(errors(run)).toStrictEqual(
      expect.arrayContaining([
        '::error::small-dark-largest: plan never became ready',
        '::error::small-dark-largest: 1 of 2 screens captured',
      ]),
    );
    expect(run.pngs).toStrictEqual(
      ['dark-default', 'dark-largest', 'light-default', 'light-largest'].map(
        (variant) => `small-${variant}/home.png`,
      ),
    );
    expect(testRuns(run)).toHaveLength(1);
  });

  it('fails when the interaction tests fail, and shows their failures', async () => {
    const run = await runTour({ PHONE: 'regular', UDID: 'SIM-REGULAR', STUB_TESTS_FAIL: '1' });
    expect(run.status).toBe(1);
    expect(errors(run)).toStrictEqual(['::error::regular-light-default: UI tests failed']);
    expect(run.output).toContain('error: -[NettUITests.Stub testFails]');
    expect(run.pngs).toStrictEqual(everyVariant('regular'));
  });

  it('refuses to run without a known phone and its simulator', async () => {
    const unknown = await runTour({ PHONE: 'tablet', UDID: 'SIM-X' });
    expect({ status: unknown.status, errors: errors(unknown) }).toStrictEqual({
      status: 1,
      errors: ["::error::PHONE must be regular or small, not 'tablet'"],
    });
    const missing = await runTour({ PHONE: 'small', UDID: '' });
    expect({ status: missing.status, errors: errors(missing), calls: missing.log }).toStrictEqual({
      status: 1,
      errors: ['::error::UDID must name the booted small simulator'],
      calls: '',
    });
  });

  it('launches the bundle id the built app carries, and stops when it carries none', async () => {
    const run = await runTour({ PHONE: 'small', UDID: 'SIM-SMALL' });
    const launches = run.log.split('\n').filter((line) => line.startsWith('xcrun simctl launch'));
    expect(launches.length).toBeGreaterThan(0);
    expect(launches.filter((line) => !line.includes(' SIM-SMALL com.example.nett '))).toStrictEqual([]);
    const missing = await runTour({ PHONE: 'small', UDID: 'SIM-SMALL', STUB_BUNDLE: '' });
    expect({ status: missing.status, errors: errors(missing) }).toStrictEqual({
      status: 1,
      errors: [expect.stringMatching(/^::error::No CFBundleIdentifier in .*Nett\.app\/Info\.plist$/u)],
    });
  });

  it('gives each interaction test a time limit, so a hung test fails as itself', async () => {
    const run = await runTour({ PHONE: 'regular', UDID: 'SIM-REGULAR' });
    expect(testRuns(run)).toStrictEqual([
      expect.stringMatching(
        / -test-timeouts-enabled YES -default-test-execution-time-allowance 300 -maximum-test-execution-time-allowance 600 /u,
      ),
    ]);
  });
});
