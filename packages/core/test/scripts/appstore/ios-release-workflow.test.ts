/**
 * The TestFlight release workflow (.github/workflows/ios-release.yml, docs/appstore/README.md).
 * The real guard is the `testflight` environment's settings (main only, a required reviewer, no
 * admin bypass): a run on another branch uses that branch's file. These tests keep the file on main
 * honest, per job, so a second job or a new trigger cannot slip past review.
 */
import { describe, expect, it } from 'vitest';
import { repoText } from '../../../../../scripts/ci/e2e-settings.ts';

const WORKFLOW = '.github/workflows/ios-release.yml';
const REPO_GUARD = "if: github.ref == 'refs/heads/main' && github.repository == 'DevAnuhas/nett'";

/** Each job under `jobs:`, as its own text. Comments and blank lines never end the block; a quoted key or a trailing comment is still a key. */
function jobs(yml: string): Map<string, string> {
  const lines = yml.slice(yml.indexOf('\njobs:\n') + '\njobs:\n'.length).split('\n');
  const found = new Map<string, string>();
  let name = '';
  for (const line of lines) {
    const filler = line.trim() === '' || line.trimStart().startsWith('#');
    const key = /^ {2}['"]?(?<job>[\w-]+)['"]?:\s*(?:#.*)?$/u.exec(line)?.groups?.job;
    if (key !== undefined) name = key;
    else if (!filler && /^\S/u.test(line)) break;
    else if (name !== '') found.set(name, `${found.get(name) ?? ''}${line}\n`);
  }
  return found;
}

/** The body of every `run:` (a one-liner, or the block under `run: |`). */
function runBodies(yml: string): string[] {
  const lines = yml.split('\n');
  return lines.flatMap((line, i) => {
    const one = /^(?<indent> *)(?:- )?run: (?<value>.*)$/u.exec(line);
    if (one?.groups === undefined) return [];
    const value = one.groups.value ?? '';
    if (!/^[|>][-+]?$/u.test(value)) return [value];
    const indent = (one.groups.indent ?? '').length;
    const rest = lines.slice(i + 1);
    const end = rest.findIndex((l) => l.trim() !== '' && l.length - l.trimStart().length <= indent);
    return [(end === -1 ? rest : rest.slice(0, end)).join('\n')];
  });
}

/** Every `uses:` reference. */
function actionRefs(yml: string): string[] {
  return [...yml.matchAll(/uses:\s*(?<ref>\S+)/gu)].map((m) => m.groups?.ref ?? '');
}

/** The events under `on:`. */
function triggers(yml: string): string[] {
  const block = /^on:\n(?<block>(?: {2}.*\n|\n)+)/mu.exec(yml)?.groups?.block ?? '';
  return [...block.matchAll(/^ {2}(?<name>[a-z_]+):/gmu)].map((m) => m.groups?.name ?? '');
}

describe('the TestFlight release workflow', () => {
  it('runs only when started by hand, never for a pull request or any other event', async () => {
    const yml = await repoText(WORKFLOW);
    expect(triggers(yml)).toStrictEqual(['workflow_dispatch']);
    expect(yml).not.toMatch(/pull_request/u);
  });

  it('puts every job behind the protected environment and the main-of-this-repository guard', async () => {
    const all = jobs(await repoText(WORKFLOW));
    expect([...all.keys()]).toStrictEqual(['testflight']);
    for (const body of all.values()) {
      expect(body).toMatch(/^ {4}environment: testflight$/mu);
      expect(body).toContain(`    ${REPO_GUARD}\n`);
    }
  });

  it('refuses any runner GitHub does not host, and keeps no git credentials', async () => {
    const yml = await repoText(WORKFLOW);
    expect(runBodies(yml)[0]).toBe('test "$RUNNER_ENVIRONMENT" = github-hosted');
    expect(yml).toMatch(
      /uses: actions\/checkout@[0-9a-f]{40} # v[\d.]+\n {8}with:\n {10}persist-credentials: false\n/u,
    );
  });

  it('asks for read-only repository access and pins every action to a commit', async () => {
    const yml = await repoText(WORKFLOW);
    expect(yml).toMatch(/^permissions:\n {2}contents: read\n/mu);
    const refs = actionRefs(yml);
    expect(refs.length).toBeGreaterThan(0);
    expect(refs.filter((ref) => !/@[0-9a-f]{40}$/u.test(ref))).toStrictEqual([]);
  });

  it('never expands an expression inside a script, so no input or secret is pasted into shell', async () => {
    const bodies = runBodies(await repoText(WORKFLOW));
    expect(bodies.length).toBeGreaterThan(3);
    expect(bodies.filter((body) => body.includes('${{'))).toStrictEqual([]);
  });

  it('writes the key only to the runner temp folder, and removes it even when a step fails', async () => {
    const yml = await repoText(WORKFLOW);
    expect(yml).toMatch(/umask 077\n[^\n]*\n {10}ASC_KEY_PATH="\$RUNNER_TEMP\/asc\.p8"/u);
    expect(yml).toMatch(
      /- name: Remove the key\n {8}if: always\(\)\n {8}run: rm -f "\$RUNNER_TEMP\/asc\.p8"/u,
    );
  });

  it('signs only the com.nettsavings.app identity, with the team from Identity.xcconfig', async () => {
    const yml = await repoText(WORKFLOW);
    expect(yml).toContain(
      "grep -qx 'NETT_BUNDLE_ID_PREFIX = com.nettsavings.app' apps/ios/Config/Identity.xcconfig",
    );
    expect(yml).toContain("sed -n 's/^DEVELOPMENT_TEAM = //p' apps/ios/Config/Identity.xcconfig");
  });

  it('never runs two uploads at once, and checks the build number is digits', async () => {
    const yml = await repoText(WORKFLOW);
    expect(yml).toMatch(/^concurrency:\n {2}group: ios-release\n {2}cancel-in-progress: false$/mu);
    expect(yml).toContain(`case "$n" in ''|*[!0-9]*)`);
  });
});

describe('the workflow reading helpers', () => {
  it('see a second job and a one-line run', () => {
    const yml = `on:\n  workflow_dispatch:\njobs:\n  a:\n    steps:\n      - run: echo \${{ secrets.X }}\n  b:\n    environment: x\n`;
    expect([...jobs(yml).keys()]).toStrictEqual(['a', 'b']);
    expect(runBodies(yml)).toStrictEqual([`echo \${{ secrets.X }}`]);
  });

  it('see a job after a column-0 comment, a quoted key and a key with a comment', () => {
    const yml = `jobs:\n  a:\n    x: 1\n# a note\n  "b":\n    y: 2\n  c: # trailing\n    z: 3\n`;
    expect([...jobs(yml).keys()]).toStrictEqual(['a', 'b', 'c']);
  });

  it('read every block style of run', () => {
    const yml = `      - run: |-\n          echo one\n      - run: >\n          echo two\n      - run: |\n          echo three\n`;
    expect(runBodies(yml).map((b) => b.trim())).toStrictEqual(['echo one', 'echo two', 'echo three']);
  });
});
