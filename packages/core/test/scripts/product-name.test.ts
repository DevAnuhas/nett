/* oxlint-disable eslint/no-template-curly-in-string -- the examples quote source code, templates included */
/**
 * The owner's rule (4 Dec 2026): the product name is "Nett" wherever a person reads it, and code
 * identifiers keep their lowercase `nett` (scripts/ci/product-name.ts, run by the CI lint job).
 * This file is one of the check's own files (SELF): it spells the lowercase word on purpose.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- runs git and the script in child processes, as CI does
import { spawnSync } from 'node:child_process';
// oxlint-disable-next-line import/no-nodejs-modules -- throwaway git repositories for the script tests
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { tmpdir } from 'node:os';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorAnnotation } from '../../../../scripts/ci/annotations.ts';
import { repoText } from '../../../../scripts/ci/e2e-settings.ts';
import { ALLOWED_LINES } from '../../../../scripts/ci/product-name-allow.ts';
import type { AllowedLine } from '../../../../scripts/ci/product-name-allow.ts';
import type { NameUse } from '../../../../scripts/ci/product-name.ts';
import {
  ALLOW_FILE,
  SELF,
  SHAPES,
  USE_REASON,
  allows,
  annotate,
  checkFiles,
  fileKind,
  findLowercaseNames,
  identifierShape,
  invalidEntries,
  isChecked,
  readCheckedFiles,
} from '../../../../scripts/ci/product-name.ts';

/** The columns (1-based) of the lowercase uses on a one-line text, read as code. */
function columns(line: string): number[] {
  return findLowercaseNames(line, 'other').map((use) => use.column);
}

/** A use on a one-line text, as findLowercaseNames reports it. */
function oneLineUse(text: string, column: number): NameUse {
  return { line: 1, column, text };
}

/** An allow entry for a file "a.ts". */
function allowEntry(text: string): AllowedLine {
  return { path: 'a.ts', text, reason: 'an identifier' };
}

/** The shape of the first lowercase "nett" on the line. */
function shapeOf(line: string): string | null {
  const at = line.search(/(?<![\p{L}\p{N}])nett(?![\p{L}\p{N}])/u);
  if (at === -1) throw new Error(`no lowercase nett in ${JSON.stringify(line)}`);
  return identifierShape(line, at);
}

describe('findLowercaseNames: the product name', () => {
  it.each([
    ['prose', 'nett checks every row and verifies the balance to the cent.', [1]],
    ['a possessive', "Something went wrong on nett's side.", [25]],
    ['a curly possessive', 'This is nett’s fault, not yours.', [9]],
    ['before a colon and a space', 'Teach nett: 4 of 5 merchants', [7]],
    ['the end of a sentence', 'Its Shortcut stops sending texts to nett.', [37]],
    ['the end of a quoted sentence', "message: 'Statements and SMS sent to nett.',", [38]],
    ['a quoted value', "  title: { default: 'nett', template: '%s – nett' },", [22, 45]],
    ['a double-quoted value', 'export const metadata = { title: "nett" };', [35]],
    ['a template literal', 'showToast(`nett starts counting from ${day}`);', [12]],
    ['a JSX text node', "<span className={cn(s.text, 'font-bold')}>nett</span>", [43]],
    ['an aria-label', '<Link href="/" aria-label="nett, home">', [28]],
    ['an HTML email', '<td style="padding: 0">Type this code into nett to sign in.</td>', [44]],
    ['a CSS comment', "/* Sonner toasts in nett's voice: ink slab, mint action. */", [21]],
    ['a JSDoc line', ' * The first day nett counts (profiles.track_from).', [18]],
    ['a hyphen with spaces', 'nett - the ledger', [1]],
    ['an em dash', 'Something went wrong – nett', [24]],
    ['markdown emphasis', 'the _nett_ ledger', [6]],
    ['a space after @', 'ask @ nett', [7]],
    ['a space after $', 'costs $ nett', [9]],
  ])('flags %s', (_case, line, expected) => {
    expect(columns(line)).toStrictEqual(expected);
  });

  it.each([
    ['the capitalised name', 'Nett checks every row.'],
    ['an env var', 'NETT_SMTP_SENDER_NAME (default "Nett")'],
    ['capitals', 'NETT-TEST is the marker'],
    ['another word', 'a nettle and Bennett, nettles, annette'],
    ['nothing', 'Import a bank statement.'],
  ])('leaves %s alone', (_case, line) => {
    expect(columns(line)).toStrictEqual([]);
  });

  it('reports the line, the column and the whole line, 1-based', () => {
    expect(findLowercaseNames('first\n  nett second\nthird nett', 'other')).toStrictEqual([
      { line: 2, column: 3, text: '  nett second' },
      { line: 3, column: 7, text: 'third nett' },
    ]);
  });
});

describe('identifier shapes', () => {
  /** Per shape: lines it allows (real ones from this repo), and near misses it must not. */
  const EXAMPLES: Record<string, { allowed: readonly string[]; nearMisses: readonly string[] }> = {
    url: {
      allowed: [
        'nett://add?token=000000',
        'git clone https://github.com/someone/nett',
        '`shortcuts://run-shortcut?name=nett&input=text&text=${encoded}`',
        'E2E_BASE_URL=https://nett-ledger.vercel.app bun run e2e',
      ],
      nearMisses: ['Open nett: https://example.com/help'],
    },
    email: {
      allowed: ['NETT_SMTP_SENDER=nett@example.com', "senderEmail: 'nett@example.com',"],
      nearMisses: ['write to nett @ example.com', 'mail nett@ them'],
    },
    scope: {
      allowed: ["import { system } from '@nett/server';", 'every @nett/* package'],
      nearMisses: ['ask @ nett'],
    },
    path: {
      allowed: [
        'apps/web/src/components/nett/wordmark.tsx',
        'cd ~/Projects/nett',
        'nett/README.md',
        'see [the guide](nett/README.md)',
        'mv dist/ nett/',
        'ls nett/ docs/',
        'mv /tmp nett/public',
      ],
      nearMisses: [
        '"Share > nett" on a statement file',
        'expect(e.why).toMatch(/nett’s fault/u);',
        'expect(text).toMatch(/nett/u);',
        'screen.getByText(/nett starts counting/u)',
        'expect(e.why).toMatch(/sent to nett/u);',
        "screen.getByRole('heading', { name: /^Teach nett/ })",
        'oneLinkOnly: /sent to nett/iu.test(words),',
        'if (/sent to nett/.test(text)) return;',
      ],
    },
    dotted: {
      allowed: [
        'select * from nett.accounts',
        'the nett.unsigned.shortcut plist',
        'Content-Disposition: attachment; filename=nett.shortcut',
        'served at app.nett',
      ],
      nearMisses: [
        'sends it to nett.',
        "'sent to nett.'",
        'nett. Then it stops',
        '(nett.)',
        'to nett.${extra}',
      ],
    },
    namespace: {
      allowed: [
        "export const NOT_NOW_KEY = 'nett:passkey-offer:not-now-until';",
        "const NO_TOKEN = 'nett:no-such-token';",
        'console.error(`[nett:${scope}] ${name}: ${message}`);',
      ],
      nearMisses: ['Teach nett: 4 of 5 merchants', '"nett: Scheduler"'],
    },
    snake: {
      allowed: ['grant usage to nett_app', 'select test_nett()'],
      nearMisses: ['the _nett_ ledger', 'nett_ alone'],
    },
    kebab: {
      allowed: [
        "const CACHE = 'nett-sw-1';",
        'docker rm -f nett-db-54329',
        'x-nett-signature: abc',
        'color: var(--nett-ink);',
        'The --nett-* palette of one theme',
      ],
      nearMisses: ['nett - the ledger', 'nett -- the ledger', '-nett at the start'],
    },
    'shell-variable': {
      allowed: ['echo $nett', 'echo "${nett}"'],
      nearMisses: ['costs $ nett', '{nett}'],
    },
    code: {
      allowed: ['All tables live in schema `nett`.', ' * A row in every `nett` table for one user'],
      nearMisses: ['`nett starts counting`', 'the `nett schema`'],
    },
    'quoted-key': {
      allowed: ['{ "mcpServers": { "nett": { "url": "…" } } }', "const SERVERS = { 'nett' : 1 };"],
      nearMisses: ["title: 'nett',", '"nett" is the name', '\'nett": 1'],
    },
  };

  it('has examples for every shape, and no examples for a shape that does not exist', () => {
    expect(Object.keys(EXAMPLES)).toStrictEqual(SHAPES.map((shape) => shape.name));
  });

  const allowedCases = Object.entries(EXAMPLES).flatMap(([name, examples]) =>
    examples.allowed.map((line) => [name, line] as const),
  );
  const nearMisses = Object.entries(EXAMPLES).flatMap(([name, examples]) =>
    examples.nearMisses.map((line) => [name, line] as const),
  );

  it.each(allowedCases)('%s: allows %j', (name, line) => {
    expect(shapeOf(line)).toBe(name);
  });

  it.each(nearMisses)('%s: does not allow the near miss %j', (_name, line) => {
    expect(shapeOf(line)).toBeNull();
  });

  it('documents every shape with an example', () => {
    expect(SHAPES.filter((shape) => !/: .*nett/u.test(shape.what)).map((shape) => shape.name)).toStrictEqual(
      [],
    );
  });

  it('flags the product name on a line that also holds identifiers, and only the name', () => {
    expect(columns("import { formatMoney } from '@nett/core/money.ts'; // nett reads it")).toStrictEqual([
      55,
    ]);
    expect(columns(' *   1. nett palette per theme      --nett-*        (raw values)')).toStrictEqual([9]);
    expect(columns('the `nett` schema belongs to nett')).toStrictEqual([30]);
    expect(columns('mail nett@example.com to reach nett')).toStrictEqual([32]);
  });
});

describe('findLowercaseNames: markdown', () => {
  const DOC = [
    '# The nett ledger',
    '',
    'Run `claude mcp add --transport http nett <url>` once; nett then answers.',
    '',
    '```sh',
    'claude mcp add --transport http nett "$URL"',
    '# nett in a shell comment is still code',
    '```',
    '',
    '~~~json',
    '{ "name": "nett" }',
    '~~~',
    '',
    '| Step | What nett does |',
    '- **nett** reads bank SMS',
  ].join('\n');

  it('flags prose, headings, tables and emphasis, and skips code spans and fenced blocks', () => {
    expect(findLowercaseNames(DOC, 'markdown').map((use) => [use.line, use.column])).toStrictEqual([
      [1, 7],
      [3, 56],
      [14, 15],
      [15, 5],
    ]);
  });

  it('reads code spans as text outside markdown: a template literal is a string', () => {
    expect(columns('Run `claude mcp add --transport http nett <url>` once')).toStrictEqual([38]);
  });

  it('knows markdown by its extension', () => {
    expect([fileKind('docs/DECISIONS.md'), fileKind('apps/web/src/app/page.tsx')]).toStrictEqual([
      'markdown',
      'other',
    ]);
  });
});

describe('allows', () => {
  it('allows the word inside the entry text, and not another on the same line', () => {
    const line = "    title: 'nett', key: 'nett',";
    expect(columns(line)).toStrictEqual([13, 26]);
    expect([
      allows(allowEntry("key: 'nett'"), oneLineUse(line, 13)),
      allows(allowEntry("key: 'nett'"), oneLineUse(line, 26)),
    ]).toStrictEqual([false, true]);
  });

  it('allows every place the text occurs on a line', () => {
    const line = 'names it "nett", and runs "nett"';
    expect(
      columns(line).map((column) => allows(allowEntry('"nett"'), oneLineUse(line, column))),
    ).toStrictEqual([true, true]);
  });

  it('matches the bare word only on a line that holds the word alone', () => {
    expect(allows(allowEntry('nett'), oneLineUse('        nett', 9))).toBe(true);
    expect(allows(allowEntry('nett'), oneLineUse('<b>nett</b>', 4))).toBe(false);
  });
});

describe('checkFiles', () => {
  const files = [
    { path: 'apps/web/src/a.tsx', text: "const KEY = 'nett';\n<p>Add nett to your Home Screen</p>" },
    { path: 'docs/b.md', text: '# nett\n\nThe `nett` schema.' },
  ];

  it('reports each use the allow list does not cover, with file, line and column', () => {
    const allowed: AllowedLine[] = [{ path: 'apps/web/src/a.tsx', text: "KEY = 'nett'", reason: 'a key' }];
    expect(checkFiles(files, allowed)).toStrictEqual([
      { file: 'apps/web/src/a.tsx', line: 2, column: 8, reason: USE_REASON },
      { file: 'docs/b.md', line: 1, column: 3, reason: USE_REASON },
    ]);
  });

  it('matches an entry only in its own file', () => {
    const allowed: AllowedLine[] = [{ path: 'docs/b.md', text: '# nett', reason: 'a heading' }];
    const found = checkFiles([{ path: 'docs/c.md', text: '# nett' }, files[1]!], allowed);
    expect(found.map((finding) => finding.file)).toStrictEqual(['docs/c.md']);
  });

  it('fails on an entry that allows nothing any more, naming it', () => {
    const allowed: AllowedLine[] = [
      { path: 'apps/web/src/a.tsx', text: "KEY = 'nett'", reason: 'a key' },
      { path: 'apps/web/src/a.tsx', text: "OLD = 'nett'", reason: 'gone' },
    ];
    expect(checkFiles([files[0]!], allowed).slice(1)).toStrictEqual([
      {
        file: ALLOW_FILE,
        reason: `apps/web/src/a.tsx: "OLD = 'nett'" allows nothing any more: delete the entry`,
      },
    ]);
  });

  it('passes when every use is allowed or capitalised', () => {
    expect(checkFiles([{ path: 'docs/d.md', text: 'Nett reads the `nett` schema.' }], [])).toStrictEqual([]);
  });
});

describe('invalidEntries', () => {
  it('refuses an entry with no reason, with nothing to allow, or for a file the check skips', () => {
    expect(
      invalidEntries([
        { path: 'docs/a.md', text: '"nett"', reason: ' ' },
        { path: 'docs/a.md', text: 'Nett', reason: 'capitalised already' },
        { path: 'docs/a.md', text: 'nett.accounts', reason: 'a shape covers it' },
        { path: 'apps/ios/App.swift', text: '"nett"', reason: 'not checked yet' },
        { path: 'docs/a.md', text: '"nett"', reason: 'the Shortcut name' },
      ]).map((finding) => finding.reason),
    ).toStrictEqual([
      String.raw`docs/a.md: "\"nett\"" has no reason`,
      'docs/a.md: "Nett" holds no lowercase "nett" that needs allowing',
      'docs/a.md: "nett.accounts" holds no lowercase "nett" that needs allowing',
      String.raw`apps/ios/App.swift: "\"nett\"": the check does not read that file`,
    ]);
  });

  it('finds nothing wrong with the real allow list, and no entry twice', () => {
    expect(invalidEntries(ALLOWED_LINES)).toStrictEqual([]);
    const keys = ALLOWED_LINES.map((entry) => `${entry.path}\u0000${entry.text}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('isChecked', () => {
  it.each([
    'apps/web/src/app/layout.tsx',
    'apps/web/public/sw.js',
    'apps/web/src/styles/tokens.css',
    'docs/DECISIONS.md',
    'docs/ios.md',
    'docs/workflows/README.md',
    'supabase/templates/magic-link.html',
    'supabase/config.jsonc',
    'supabase/functions/mcp/index.ts',
    'packages/server/src/db.ts',
    'packages/server/test/db/fixtures/gotrue-sessions.sql',
    'packages/mcp/src/descriptions.ts',
    'packages/app-api/src/index.ts',
    'packages/app-api/fixtures/get-workspace.json',
    'e2e/journeys/j01.spec.ts',
    'scripts/test-db.sh',
    '.github/workflows/ci.yml',
    'AGENTS.md',
    'CLAUDE.md',
    'playwright.config.ts',
  ])('checks %s', (file) => {
    expect(isChecked(file)).toBe(true);
  });

  it.each([
    ['the iOS app, until its own copy pass adds it', 'apps/ios/Nett/App.swift'],
    ['the iOS docs, until their own copy pass removes the exclusion', 'docs/ios/README.md'],
    ['applied migrations', 'supabase/migrations/0001_init.sql'],
    ['artwork', 'brand/nett-mark.svg'],
    ['images', 'docs/screenshots/home-390-light.png'],
    ['the signed Shortcut', 'apps/web/public/shortcuts/nett-v4.shortcut'],
    ['bank statement fixtures', 'packages/core/test/fixtures/scenarios/a/statement.csv'],
    ['package names', 'package.json'],
    ['the lock file', 'bun.lock'],
    ['a file only named like a checked one', 'AGENTS.md.orig'],
    ...SELF.map((file) => ['its own file', file]),
  ])('skips %s: %s', (_case, file) => {
    expect(isChecked(file)).toBe(false);
  });
});

describe('annotate', () => {
  it('pins a use to its file, line and column, with file:line in the text for the log', () => {
    expect(
      annotate({ file: 'apps/web/src/app/layout.tsx', line: 19, column: 22, reason: 'write "Nett"' }),
    ).toBe(
      '::error file=apps/web/src/app/layout.tsx,line=19,col=22,title=Product name::apps/web/src/app/layout.tsx:19: write "Nett"',
    );
  });

  it('pins a stale or invalid entry to the allow file alone', () => {
    expect(annotate({ file: ALLOW_FILE, reason: 'docs/a.md: "x" allows nothing any more' })).toBe(
      `::error file=${ALLOW_FILE},title=Product name::${ALLOW_FILE}: docs/a.md: "x" allows nothing any more`,
    );
  });

  it('escapes the file property as GitHub workflow commands require', () => {
    expect(errorAnnotation('T', 'm', { file: 'a,b:c.md', line: 2 })).toBe(
      '::error file=a%2Cb%3Ac.md,line=2,title=T::m',
    );
  });
});

describe('the CI lint job', () => {
  it('runs the product-name check, inside the existing required job', async () => {
    const workflow = await repoText('.github/workflows/ci.yml');
    const lint = workflow.slice(workflow.indexOf('\n  lint:\n'), workflow.indexOf('\n  typecheck:\n'));
    expect(lint).toContain('\n        run: bun scripts/ci/product-name.ts\n');
  });
});

describe('the product-name script', () => {
  const SCRIPT = decodeURIComponent(
    new URL('../../../../scripts/ci/product-name.ts', import.meta.url).pathname,
  );
  const dirs: { scratch: string; repo: string; empty: string } = { scratch: '', repo: '', empty: '' };

  /** Git and bun see only the fixture: no global config, and no repository above the scratch folder. */
  function env(): Record<string, string> {
    return {
      PATH: process.env.PATH ?? '',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CEILING_DIRECTORIES: dirs.scratch,
    };
  }

  function git(cwd: string, ...args: string[]): void {
    // oxlint-disable-next-line node/no-sync -- a few short git calls to build the fixture
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: env() });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  }

  async function put(file: string, text: string): Promise<void> {
    await mkdir(path.dirname(path.join(dirs.repo, file)), { recursive: true });
    await writeFile(path.join(dirs.repo, file), text);
  }

  /** Runs the script as the lint job does: bun, from the repository root. */
  function runCheck(cwd: string): { status: number | null; lines: string[] } {
    // oxlint-disable-next-line node/no-sync -- one short child process per test; the exit code is the point
    const result = spawnSync('bun', [SCRIPT], { cwd, env: env(), encoding: 'utf8' });
    return { status: result.status, lines: result.stdout.split('\n').filter((line) => line !== '') };
  }

  beforeAll(async () => {
    dirs.scratch = await mkdtemp(path.join(tmpdir(), 'nett-product-name-'));
    dirs.repo = path.join(dirs.scratch, 'repo');
    dirs.empty = path.join(dirs.scratch, 'empty');
    await mkdir(dirs.empty);
    await mkdir(dirs.repo);
    git(dirs.repo, 'init', '-q', '-b', 'main');
    await put('docs/guide.md', '# Guide\n\nnett reads bank SMS.\n');
    await put('docs/ios/notes.md', 'nett on iPhone\n');
    await put('apps/web/src/a.tsx', "export const KEY = 'nett:key';\n");
    await put('docs/gone.md', 'nett\n');
    await put('docs/logo.png', 'nett');
    git(dirs.repo, 'add', '.');
    await rm(path.join(dirs.repo, 'docs/gone.md'));
    await put('docs/untracked.md', 'nett\n');
    git(dirs.empty, 'init', '-q', '-b', 'main');
  });

  afterAll(async () => {
    await rm(dirs.scratch, { recursive: true, force: true });
  });

  it('reads the tracked, checked text files that still exist', async () => {
    await expect(readCheckedFiles(dirs.repo)).resolves.toStrictEqual([
      { path: 'apps/web/src/a.tsx', text: "export const KEY = 'nett:key';\n" },
      { path: 'docs/guide.md', text: '# Guide\n\nnett reads bank SMS.\n' },
    ]);
  });

  it('fails with an annotation on the use, pinned to its file and line', () => {
    const { status, lines } = runCheck(dirs.repo);
    expect(status).toBe(1);
    expect(lines[0]).toMatch(/^checked 2 file\(s\) for a lowercase "nett": \d+ finding\(s\)$/u);
    expect(lines).toContain(
      '::error file=docs/guide.md,line=3,col=1,title=Product name::docs/guide.md:3: lowercase "nett" as the ' +
        'product name: write "Nett". If it is an identifier no shape covers, list the line in ' +
        `${ALLOW_FILE} with a reason`,
    );
  });

  it('fails closed with no files to check, or outside a repository', () => {
    expect(runCheck(dirs.empty)).toStrictEqual({
      status: 1,
      lines: ['::error title=Product name::no files to check: run this from the repo root'],
    });
    const outside = runCheck(dirs.scratch);
    expect(outside.status).toBe(1);
    expect(outside.lines).toStrictEqual([
      expect.stringMatching(/^::error title=Product name::could not check: /u),
    ]);
  });
});
