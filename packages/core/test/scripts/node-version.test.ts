/**
 * CI runs on the Node that .nvmrc pins, and that pin and the running Node satisfy package.json's
 * engines.node (scripts/ci/node-version.ts; the setup action runs it after actions/setup-node).
 */
// oxlint-disable-next-line import/no-nodejs-modules -- reads the repo's own .nvmrc and package.json
import { readFileSync } from 'node:fs';
// oxlint-disable-next-line import/no-nodejs-modules -- builds a file URL the way Node gives a module one
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { enginesNode, isEntry, nodeProblems } from '../../../../scripts/ci/node-version.ts';

const PINNED = { engines: '>=24', pin: '24.22.3', running: '24.22.3', ci: true };

describe('nodeProblems', () => {
  it('passes the pinned Node in CI', () => {
    expect(nodeProblems(PINNED)).toStrictEqual([]);
  });

  it('fails a Node below engines, as the runner image’s own Node (no Promise.try)', () => {
    expect(nodeProblems({ ...PINNED, running: '22.9.0', ci: false })).toStrictEqual([
      'Node 22.9.0 is below engines >=24',
    ]);
  });

  it('fails a pin below engines, and a pin that is not one exact version', () => {
    expect([
      nodeProblems({ ...PINNED, pin: '22.21.1', ci: false }),
      nodeProblems({ ...PINNED, pin: '24', ci: false }),
    ]).toStrictEqual([
      ['.nvmrc pins 22.21.1, below engines >=24'],
      ['.nvmrc "24" is not one exact version (major.minor.patch)'],
    ]);
  });

  it('in CI, fails a Node other than the pin: setup-node did not take', () => {
    expect(nodeProblems({ ...PINNED, running: '24.11.1' })).toStrictEqual([
      'CI runs Node 24.11.1, not the 24.22.3 that .nvmrc pins',
    ]);
  });

  it('outside CI, passes any Node at or above engines (a newer one on a laptop)', () => {
    expect(nodeProblems({ ...PINNED, running: '26.8.1', ci: false })).toStrictEqual([]);
  });

  it('compares each part as a number: 24.10.0 is above 24.9.0', () => {
    expect(
      nodeProblems({ engines: '>=24.9.0', pin: '24.22.3', running: '24.10.0', ci: false }),
    ).toStrictEqual([]);
  });

  it('refuses an engines range it cannot read, rather than passing it', () => {
    expect(nodeProblems({ ...PINNED, engines: '^24' })).toStrictEqual([
      'engines.node "^24" is not ">=<version>", the one form this reads',
    ]);
  });
});

describe('enginesNode', () => {
  it('reads engines.node, and gives "" when the manifest has none', () => {
    expect([
      enginesNode({ engines: { node: '>=24' } }),
      enginesNode({ engines: {} }),
      enginesNode({}),
      enginesNode(null),
    ]).toStrictEqual(['>=24', '', '', '']);
  });
});

describe('the repo’s own pin', () => {
  it('is one exact version that satisfies engines, and passes as the Node CI runs', () => {
    // oxlint-disable-next-line node/no-sync -- a test reading two small repo files
    const pin = readFileSync(new URL('../../../../.nvmrc', import.meta.url), 'utf8').trim();
    // oxlint-disable-next-line node/no-sync -- see above
    const packageJson = readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8');
    const manifest: unknown = JSON.parse(packageJson);
    expect(nodeProblems({ engines: enginesNode(manifest), pin, running: pin, ci: true })).toStrictEqual([]);
  });
});

describe('isEntry', () => {
  const file = '/repo/scripts/ci/node-version.ts';
  const url = pathToFileURL(file).href;

  it('runs the check when Node has no import.meta.main (23.6 to 23.11, 24.0 to 24.1) and was given this file', () => {
    expect([
      isEntry(undefined, url, file),
      isEntry(undefined, url, '/repo/scripts/ci/../ci/node-version.ts'),
    ]).toStrictEqual([true, true]);
  });

  it('does not run it when another file was given, or none', () => {
    expect([isEntry(undefined, url, '/repo/scripts/ci/other.ts'), isEntry(undefined, url)]).toStrictEqual([
      false,
      false,
    ]);
  });

  it('takes import.meta.main where Node has it', () => {
    expect([isEntry(true, url, '/elsewhere.ts'), isEntry(false, url, file)]).toStrictEqual([true, false]);
  });
});
