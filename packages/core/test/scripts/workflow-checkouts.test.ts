/**
 * How the workflows check out the repository (D-120). A sparse checkout may use a blob-less clone:
 * it downloads only the few files it lists. A full checkout must not: a blob-less clone followed
 * by a full checkout downloads every file one at a time, and once stalled a required check past
 * its time limit. A shallow full fetch is faster and never lazy-loads.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- lists the workflow files
import { readdir } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { repoText } from '../../../../scripts/ci/e2e-settings.ts';

const WORKFLOWS = '.github/workflows';

/** The text of each `actions/checkout` step: its `uses` line and every line indented under it. */
function checkoutSteps(yml: string): string[] {
  const lines = yml.split('\n');
  return lines.flatMap((line, i) => {
    const indent = /^(?<indent> *)- uses: actions\/checkout@/u.exec(line)?.groups?.indent;
    if (indent === undefined) return [];
    const rest = lines.slice(i + 1);
    const end = rest.findIndex((l) => l.trim() !== '' && l.length - l.trimStart().length <= indent.length);
    return [[line, ...(end === -1 ? rest : rest.slice(0, end))].join('\n')];
  });
}

async function workflowSteps(): Promise<{ file: string; step: string }[]> {
  const listed = await readdir(new URL(`../../../../${WORKFLOWS}/`, import.meta.url));
  const files = listed.filter((f) => f.endsWith('.yml'));
  const texts = await Promise.all(files.map(async (f) => repoText(`${WORKFLOWS}/${f}`)));
  return files.flatMap((file, i) => checkoutSteps(texts[i] ?? '').map((step) => ({ file, step })));
}

describe('checkouts in the workflows', () => {
  it('filter blobs only when they check out a sparse list', async () => {
    const steps = await workflowSteps();
    const full = steps.filter(({ step }) => !step.includes('sparse-checkout'));
    expect(full.filter(({ step }) => step.includes('blob:none')).map(({ file }) => file)).toStrictEqual([]);
  });

  it('finds both kinds, so the check above is not vacuous', async () => {
    const steps = await workflowSteps();
    const sparse = steps.filter(({ step }) => step.includes('sparse-checkout'));
    expect([steps.length > sparse.length, sparse.length > 0]).toStrictEqual([true, true]);
  });

  it('reads a step to its end, and no further', () => {
    const yml = [
      'jobs:',
      '  a:',
      '    steps:',
      '      - uses: actions/checkout@v4',
      "        with: { filter: 'blob:none' }",
      '',
      '      - run: echo sparse-checkout',
      '      - uses: actions/checkout@v4',
      '        with:',
      '          sparse-checkout: scripts/ci',
      '  b:',
      '    steps: []',
    ].join('\n');
    expect(checkoutSteps(yml)).toStrictEqual([
      "      - uses: actions/checkout@v4\n        with: { filter: 'blob:none' }\n",
      '      - uses: actions/checkout@v4\n        with:\n          sparse-checkout: scripts/ci',
    ]);
  });

  // e2e-production.yml already writes steps this way (`- name:` first, `uses:` on a later line).
  it('reads a checkout step whose name comes before its uses line', () => {
    const yml = [
      'jobs:',
      '  a:',
      '    steps:',
      '      - name: Check out the deployed commit',
      '        uses: actions/checkout@v4',
      "        with: { filter: 'blob:none' }",
      '      - run: echo next',
    ].join('\n');
    expect(checkoutSteps(yml).map((step) => step.includes('blob:none'))).toStrictEqual([true]);
  });
});
