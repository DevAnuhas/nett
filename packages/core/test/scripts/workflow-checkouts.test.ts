/**
 * How the workflows check out the repository (D-120). A sparse checkout may use a blob-less clone:
 * it then fetches only the few files it lists. A full checkout must not filter: a blob-less clone
 * followed by a full checkout makes a second fetch for every file's contents, and that second fetch
 * once stalled a required check past its time limit. A plain shallow fetch gets everything at once.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- lists the workflow files
import { readdir } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { repoText } from '../../../../scripts/ci/e2e-settings.ts';

const WORKFLOWS = '.github/workflows';

/** A `uses:` naming actions/checkout, anywhere in a step: after its dash or on a later line, quoted or not. */
const CHECKOUT = /^ *(?:-\s+)?uses:\s*['"]?actions\/checkout@/mu;
/** A sparse list: the `sparse-checkout` key with a value (not the cone-mode key, not a comment). */
const SPARSE = /^ *sparse-checkout:\s*\S/mu;
/** Any partial-clone filter, as a key of its own or inside an inline `with: { … }`. */
const FILTER = /(?:^ *|[{,]\s*)filter:/mu;

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/** A blank or comment-only line, which never ends a step. */
function isFiller(line: string): boolean {
  const text = line.trim();
  return text === '' || text.startsWith('#');
}

/**
 * The text of each list item that checks out the repository: its `- ` line and every line indented
 * deeper than its dash, however the step is written (`name:` or `with:` first, a quoted `uses`).
 */
function checkoutSteps(yml: string): string[] {
  const lines = yml.split('\n');
  return lines.flatMap((line, i) => {
    if (!/^ *-\s+\S/u.test(line)) return [];
    const dash = indentOf(line);
    const rest = lines.slice(i + 1);
    const end = rest.findIndex((l) => !isFiller(l) && indentOf(l) <= dash);
    const step = [line, ...(end === -1 ? rest : rest.slice(0, end))].join('\n');
    return CHECKOUT.test(step) ? [step] : [];
  });
}

/** Whether a checkout step checks out a sparse list. */
function isSparse(step: string): boolean {
  return SPARSE.test(step);
}

/** Whether a checkout step asks for a partial clone. */
function hasFilter(step: string): boolean {
  return FILTER.test(step);
}

async function workflowSteps(): Promise<{ file: string; step: string }[]> {
  const listed = await readdir(new URL(`../../../../${WORKFLOWS}/`, import.meta.url));
  const files = listed.filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));
  const texts = await Promise.all(files.map(async (f) => repoText(`${WORKFLOWS}/${f}`)));
  return files.flatMap((file, i) => checkoutSteps(texts[i] ?? '').map((step) => ({ file, step })));
}

describe('checkouts in the workflows', () => {
  it('filter only when they check out a sparse list', async () => {
    const steps = await workflowSteps();
    const full = steps.filter(({ step }) => !isSparse(step));
    expect(full.filter(({ step }) => hasFilter(step)).map(({ file }) => file)).toStrictEqual([]);
  });

  it('finds both kinds, so the check above is not vacuous', async () => {
    const steps = await workflowSteps();
    const sparse = steps.filter(({ step }) => isSparse(step));
    expect([steps.length > sparse.length, sparse.length > 0]).toStrictEqual([true, true]);
  });

  it('finds a checkout however its step is written', () => {
    const yml = [
      'jobs:',
      '  a:',
      '    steps:',
      '      - with: { ref: main }',
      '        uses: actions/checkout@v4',
      "      - uses: 'actions/checkout@v4'",
      '      -  uses: actions/checkout@0123456789abcdef0123456789abcdef01234567 # v4',
      '      - uses: actions/setup-node@v4',
      '      - run: echo uses actions/checkout@v4',
    ].join('\n');
    expect(checkoutSteps(yml)).toHaveLength(3);
  });

  it('keeps a comment inside a step as part of it', () => {
    const yml = [
      '    steps:',
      '      - uses: actions/checkout@v4',
      '        with:',
      '    # a note written at the wrong depth',
      "          filter: 'blob:none'",
      '      - run: echo next',
    ].join('\n');
    expect(checkoutSteps(yml).map((step) => hasFilter(step))).toStrictEqual([true]);
  });

  it('reads any filter, and sparse only from a real list', () => {
    const steps = [
      "- uses: actions/checkout@v4\n  with: { filter: 'tree:0' }",
      '- uses: actions/checkout@v4\n  with:\n    filter: blob:none',
      '- uses: actions/checkout@v4\n  with:\n    # sparse-checkout: scripts/ci\n    sparse-checkout-cone-mode: false',
      '- uses: actions/checkout@v4\n  with:\n    sparse-checkout: |\n      scripts/ci',
      '- uses: actions/checkout@v4\n  with: { fetch-depth: 0 }',
    ];
    expect(steps.map((step) => [hasFilter(step), isSparse(step)])).toStrictEqual([
      [true, false],
      [true, false],
      [false, false],
      [false, true],
      [false, false],
    ]);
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
