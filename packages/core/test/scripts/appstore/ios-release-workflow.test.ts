/**
 * The TestFlight release workflow (.github/workflows/ios-release.yml, docs/appstore/README.md) holds
 * the App Store Connect key. The repository is public, so the guarantees that keep the key from
 * pull requests and forks are checked here, not trusted to review.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- reads the workflow file from the repository
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const WORKFLOW = new URL('../../../../../.github/workflows/ios-release.yml', import.meta.url);

async function workflow(): Promise<string> {
  return readFile(WORKFLOW, 'utf8');
}

/** The events under `on:`, by name. */
async function triggers(): Promise<string[]> {
  const yml = await workflow();
  const block = /^on:\n(?<block>(?: {2}.*\n|\n)+)/mu.exec(yml)?.groups?.block ?? '';
  return [...block.matchAll(/^ {2}(?<name>[a-z_]+):/gmu)].map((m) => m.groups?.name ?? '');
}

/** Every `uses:` reference in the workflow. */
async function actions(): Promise<string[]> {
  const yml = await workflow();
  return [...yml.matchAll(/uses:\s*(?<ref>\S+)/gu)].map((m) => m.groups?.ref ?? '');
}

describe('the TestFlight release workflow', () => {
  it('runs only when started by hand, never for a pull request, a fork or another event', async () => {
    await expect(triggers()).resolves.toStrictEqual(['workflow_dispatch']);
    await expect(workflow()).resolves.not.toMatch(/pull_request/u);
  });

  it('uses the protected environment, from main of this repository only', async () => {
    await expect(workflow()).resolves.toMatch(/^ {4}environment: testflight$/mu);
    await expect(workflow()).resolves.toMatch(
      /^ {4}if: github\.ref == 'refs\/heads\/main' && github\.repository == 'DevAnuhas\/nett'$/mu,
    );
  });

  it('asks for read-only repository access', async () => {
    await expect(workflow()).resolves.toMatch(/^permissions:\n {2}contents: read\n/mu);
  });

  it('pins every action to a commit', async () => {
    const refs = await actions();
    expect(refs.length).toBeGreaterThan(0);
    expect(refs.filter((ref) => !/@[0-9a-f]{40}$/u.test(ref))).toStrictEqual([]);
  });

  it('writes the key only to the runner temp folder, and removes it even when a step fails', async () => {
    await expect(workflow()).resolves.toMatch(/umask 077/u);
    await expect(workflow()).resolves.toMatch(/ASC_KEY_PATH="\$RUNNER_TEMP\/asc\.p8"/u);
    await expect(workflow()).resolves.toMatch(
      /- name: Remove the key\n {8}if: always\(\)\n {8}run: rm -f "\$RUNNER_TEMP\/asc\.p8"/u,
    );
    await expect(workflow()).resolves.not.toMatch(/echo .*secrets\./u);
  });

  it('refuses to sign anything but the com.nettsavings.app identity', async () => {
    await expect(workflow()).resolves.toMatch(
      /grep -qx 'NETT_BUNDLE_ID_PREFIX = com\.nettsavings\.app' apps\/ios\/Config\/Identity\.xcconfig/u,
    );
  });

  it('never runs two uploads at once, so build numbers cannot collide', async () => {
    await expect(workflow()).resolves.toMatch(
      /^concurrency:\n {2}group: ios-release\n {2}cancel-in-progress: false$/mu,
    );
  });
});
