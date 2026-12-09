/**
 * The owner's rule (4 Dec 2026): the product name is written "Nett", with a capital N, everywhere a
 * person reads it: UI copy, page titles, the PWA name, notifications, emails, docs, comments, and the
 * tests and fixtures that assert copy. Code identifiers, package names, schema names, URL schemes,
 * domains, env vars and paths keep their lowercase `nett`.
 *
 * findLowercaseNames returns every standalone lowercase "nett" in a text that is not one of the
 * identifier shapes in SHAPES. "Standalone" means no letter or digit touches it, so "Nett", "NETT"
 * (and env vars like NETT_SMTP_SENDER), "nettle" and "Bennett" are never matches: only the exact
 * lowercase word is. What no shape can tell apart, such as `key: 'nett'` (an identifier) and
 * `title: 'nett'` (the name), is decided line by line in product-name-allow.ts, each with a reason.
 * checkFiles applies that list and also fails on an entry that no longer allows anything, so the
 * list cannot rot into a blanket pass.
 *
 * Known gaps, which only a parser would close: the word alone in a TypeScript template literal
 * (`` `nett` ``) passes as a code span, and Markdown code spans are not read at all, so a code span
 * quoting copy (an email subject) must be checked by eye. Two more the shapes cannot tell apart:
 * prose with a slash ("a nett/month plan", "the nett/iPhone app") passes as a path, and a regex
 * escape next to the word (`/\bnett\b/`, `/to\snett/`) hides it, since `b` and `s` count as
 * letters that touch it.
 *
 * The lint job (.github/workflows/ci.yml) runs this file over the tracked files under CHECKED_PATHS.
 *
 * Usage, from the repo root: bun scripts/ci/product-name.ts
 */
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { errorAnnotation } from './annotations.ts';
import { ALLOWED_LINES } from './product-name-allow.ts';
import type { AllowedLine } from './product-name-allow.ts';

/**
 * Where the check looks: a directory (ending in "/") or a single file, repo-relative.
 *
 * Not here yet, on purpose: `apps/ios/`. The iPhone app gets its own copy pass, which adds it with
 * one line. `packages/app-api/` is checked, its recorded fixtures included:
 * they hold the server's words as the iPhone receives them.
 * Not here at all: `supabase/migrations/` (applied history, where `nett` is almost always the schema;
 * prose there is SQL comments nobody but a developer reads), `brand/` (artwork and binaries), and
 * root package and lock files (package names only).
 */
export const CHECKED_PATHS: readonly string[] = [
  '.github/',
  'AGENTS.md',
  'CLAUDE.md',
  'apps/site/',
  'apps/web/',
  'docs/',
  'e2e/',
  'packages/app-api/',
  'packages/core/',
  'packages/mcp/',
  'packages/server/',
  'packages/tokens/',
  'playwright.config.ts',
  'scripts/',
  'shortcut/',
  'supabase/config.jsonc',
  'supabase/functions/',
  'supabase/templates/',
  'vitest.config.ts',
];

/**
 * Inside CHECKED_PATHS but not checked yet: the iPhone app's docs. Their own copy pass deletes this
 * line.
 */
export const NOT_YET_CHECKED: readonly string[] = ['docs/ios/'];

/** The check's own files: they spell the lowercase word on purpose, as examples and allow-list text. */
export const SELF: readonly string[] = [
  'scripts/ci/product-name.ts',
  'scripts/ci/product-name-allow.ts',
  'packages/core/test/scripts/product-name.test.ts',
];

/**
 * Text files only. Binaries (images, the signed .shortcut, xlsx) are left out by extension, and so
 * are bank statement fixtures (.csv): they hold a bank's text, not ours.
 */
const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  '.cjs',
  '.css',
  '.html',
  '.js',
  '.json',
  '.jsonc',
  '.md',
  '.mjs',
  '.sh',
  '.sql',
  '.svg',
  '.ts',
  '.tsx',
  '.txt',
  '.yaml',
  '.yml',
]);

export const ALLOW_FILE = 'scripts/ci/product-name-allow.ts';
const NAME = 'nett';
/** The lowercase word with no letter or digit on either side. */
const LOWERCASE_NAME = /(?<![\p{L}\p{N}])nett(?![\p{L}\p{N}])/gu;
const LETTER_OR_DIGIT = /^[\p{L}\p{N}]$/u;
/** What ends the path segment before a slash: a letter, a digit, or one of . _ - ~ */
const PATH_SEGMENT_END = /^[\p{L}\p{N}._~-]$/u;
/** What follows a regex literal's closing slash: its flags, then the end of the expression or a method call. */
const REGEX_CLOSE = /^[dgimsuvy]*(?:[\s),;\]}.]|$)/u;
/** A slash that opens a regex literal earlier on the line (after an operator, bracket or space), not yet closed. */
const REGEX_OPEN = /(?:^|[\s(=,:[!&|?{};])\/[^/]*$/u;
const IDENTIFIER_START = /^[A-Za-z_]$/u;
/** scheme://anything up to a space, quote or bracket. */
const URL_PATTERN = /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s'"`<>()[\]{}]*/gu;
const EMAIL = /[\w.%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/gu;
/** What follows `nett:` in a namespaced key: a letter, a digit or a template's `${`. */
const NAMESPACE_NEXT = /^[A-Za-z0-9$]$/u;
const QUOTES: ReadonlySet<string> = new Set(["'", '"']);
/** A markdown code span: a run of backticks, then anything, then the same run. */
const CODE_SPAN = /(?<ticks>`+).+?\k<ticks>/gu;
const FENCE = /^\s*(?:```|~~~)/u;

function charAt(line: string, index: number): string {
  return index < 0 ? '' : (line[index] ?? '');
}

function isLetterOrDigit(char: string): boolean {
  return LETTER_OR_DIGIT.test(char);
}

/** The character `offset` places before the word (1: right before it), or '' past the line's start. */
function before(line: string, at: number, offset = 1): string {
  return charAt(line, at - offset);
}

/** The character `offset` places after the word (1: right after it), or '' past the line's end. */
function after(line: string, at: number, offset = 1): string {
  return charAt(line, at + NAME.length + offset - 1);
}

/** Whether the "nett" at `at` lies wholly inside one of the pattern's matches on the line. */
function insideMatch(line: string, at: number, pattern: RegExp): boolean {
  return [...line.matchAll(pattern)].some(
    (match) => match.index <= at && at + NAME.length <= match.index + match[0].length,
  );
}

/**
 * Whether the slash right after the word closes a regex literal (`toMatch(/sent to nett/u)`): flags
 * or the end of the expression follow it, and an open regex starts before the word. Then "nett/"
 * is copy, not a path segment.
 */
function closesRegex(line: string, at: number): boolean {
  return REGEX_CLOSE.test(line.slice(at + NAME.length + 1)) && REGEX_OPEN.test(line.slice(0, at));
}

/** `nett` + joiner + a letter or digit, or a letter or digit + joiner + `nett`. */
function joined(line: string, at: number, joiner: string): boolean {
  return (
    (after(line, at) === joiner && isLetterOrDigit(after(line, at, 2))) ||
    (before(line, at) === joiner && isLetterOrDigit(before(line, at, 2)))
  );
}

export interface Shape {
  readonly name: string;
  /** What the shape is, with real examples. */
  readonly what: string;
  readonly test: (line: string, at: number) => boolean;
}

/**
 * The identifier shapes a lowercase `nett` may take, decided one by one. Each is checked on the
 * single line that holds the word, around the index `at` where the word starts.
 *
 * Decided against, so they stay findings unless product-name-allow.ts lists the line:
 * - a quoted value (`'nett'`, `"nett"`): `title: 'nett'` is the name, `key: 'nett'` an identifier,
 *   and only a reader can tell which;
 * - a bare word in code (`nett: (` as an object key, `schema nett` in SQL), for the same reason.
 * - a regex literal (`toMatch(/nett’s fault/u)`) asserts copy: a slash after a bracket, an
 *   operator, a quote or a space opens a regex, so the word after it is not a path segment.
 * Known gap, kept because closing it would cost more than it risks: a hyphenated prose compound
 * ("nett-owned") passes as kebab-case. Write it "Nett-owned" anyway.
 */
export const SHAPES: readonly Shape[] = [
  {
    name: 'url',
    what: 'inside a URL: nett://add, https://github.com/o/nett, shortcuts://run-shortcut?name=nett',
    test: (line, at) => insideMatch(line, at, URL_PATTERN),
  },
  {
    name: 'email',
    what: 'inside an email address: nett@example.com',
    test: (line, at) => insideMatch(line, at, EMAIL),
  },
  {
    name: 'scope',
    what: 'an npm scope: @nett/core, @nett/server',
    test: (line, at) => before(line, at) === '@',
  },
  {
    name: 'path',
    what: 'a path segment: components/nett/wordmark.tsx, ~/Projects/nett, nett/README.md',
    test: (line, at) => {
      if (before(line, at) !== '/') return after(line, at) === '/' && !closesRegex(line, at);
      // The slash must end a path segment (Projects/nett); after `(`, `=`, a quote or a space it opens a regex.
      return PATH_SEGMENT_END.test(before(line, at, 2));
    },
  },
  {
    name: 'dotted',
    what: 'a dotted name: nett.accounts (a schema), nett.app (a domain), nett.unsigned.shortcut (a file)',
    test: (line, at) =>
      (after(line, at) === '.' && IDENTIFIER_START.test(after(line, at, 2))) ||
      (before(line, at) === '.' && isLetterOrDigit(before(line, at, 2))),
  },
  {
    name: 'namespace',
    // oxlint-disable-next-line eslint/no-template-curly-in-string -- it quotes source code that holds a template
    what: 'a namespaced key, with no space after the colon: nett:passkey-offer:not-now-until, [nett:${scope}]',
    test: (line, at) => after(line, at) === ':' && NAMESPACE_NEXT.test(after(line, at, 2)),
  },
  {
    name: 'snake',
    what: 'snake_case: nett_app, test_nett (markdown _nett_ is emphasis, so it is not)',
    test: (line, at) => joined(line, at, '_'),
  },
  {
    name: 'kebab',
    what: 'kebab-case: nett-sw-1, nett-db-5432, x-nett-signature; a CSS custom property: --nett-ink, --nett-*',
    test: (line, at) => joined(line, at, '-') || (before(line, at) === '-' && before(line, at, 2) === '-'),
  },
  {
    name: 'shell-variable',
    // oxlint-disable-next-line eslint/no-template-curly-in-string -- it quotes source code that holds a template
    what: 'a shell variable: $nett, ${nett}. Env vars are uppercase (NETT_SMTP_SENDER), so never a match',
    test: (line, at) => before(line, at) === '$' || (before(line, at) === '{' && before(line, at, 2) === '$'),
  },
  {
    name: 'code',
    what: 'the word alone in backticks, as comments and docs write an identifier: the `nett` schema',
    test: (line, at) => before(line, at) === '`' && after(line, at) === '`',
  },
  {
    name: 'quoted-key',
    what: 'a quoted object or JSON key: "nett": { … }, but not a quoted value',
    test: (line, at) => {
      const quote = before(line, at);
      return (
        QUOTES.has(quote) && after(line, at) === quote && /^\s*:/u.test(line.slice(at + NAME.length + 1))
      );
    },
  },
];

/** The shape the "nett" starting at `at` takes, or null when it reads as the product name. */
export function identifierShape(line: string, at: number): string | null {
  return SHAPES.find((shape) => shape.test(line, at))?.name ?? null;
}

export type FileKind = 'markdown' | 'other';

export function fileKind(file: string): FileKind {
  return file.endsWith('.md') ? 'markdown' : 'other';
}

/** A lowercase "nett" that reads as the product name. Line and column are 1-based. */
export interface NameUse {
  readonly line: number;
  readonly column: number;
  /** The whole line it is on. */
  readonly text: string;
}

/**
 * Every lowercase "nett" in the text that no identifier shape explains. In markdown, code is code:
 * a word inside an inline code span (`nett` schema) or a fenced block (```sh … ```) is not prose.
 */
export function findLowercaseNames(text: string, kind: FileKind): NameUse[] {
  const uses: NameUse[] = [];
  let inFence = false;
  for (const [index, line] of text.split('\n').entries()) {
    if (kind === 'markdown' && FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    for (const match of line.matchAll(LOWERCASE_NAME)) {
      if (identifierShape(line, match.index) !== null) continue;
      if (kind === 'markdown' && insideMatch(line, match.index, CODE_SPAN)) continue;
      uses.push({ line: index + 1, column: match.index + 1, text: line });
    }
  }
  return uses;
}

/**
 * Whether the use's "nett" lies inside one of the places the entry's text occurs on that line. The
 * bare word as the text would allow every "nett" in the file, so it matches only a line that holds
 * the word alone (JSX text on a line of its own).
 */
export function allows(entry: AllowedLine, use: NameUse): boolean {
  if (entry.text === NAME) return use.text.trim() === NAME;
  const at = use.column - 1;
  for (let from = use.text.indexOf(entry.text); from !== -1; from = use.text.indexOf(entry.text, from + 1)) {
    if (from <= at && at + NAME.length <= from + entry.text.length) return true;
  }
  return false;
}

export function isChecked(file: string): boolean {
  const inPath = (prefix: string): boolean =>
    prefix.endsWith('/') ? file.startsWith(prefix) : file === prefix;
  return (
    CHECKED_PATHS.some((prefix) => inPath(prefix)) &&
    !NOT_YET_CHECKED.some((prefix) => inPath(prefix)) &&
    !SELF.includes(file) &&
    TEXT_EXTENSIONS.has(path.extname(file))
  );
}

export interface SourceFile {
  /** Repo-relative, with forward slashes, as git prints it. */
  readonly path: string;
  readonly text: string;
}

export interface Finding {
  readonly file: string;
  readonly line?: number;
  readonly column?: number;
  readonly reason: string;
}

export const USE_REASON =
  `lowercase "nett" as the product name: write "Nett". ` +
  `If it is an identifier no shape covers, list the line in ${ALLOW_FILE} with a reason`;

/** Entries that cannot work: no reason, no lowercase word in the text, or a file the check skips. */
export function invalidEntries(entries: readonly AllowedLine[]): Finding[] {
  return entries.flatMap((entry) => {
    const where = `${entry.path}: ${JSON.stringify(entry.text)}`;
    if (entry.reason.trim() === '') return [{ file: ALLOW_FILE, reason: `${where} has no reason` }];
    if (findLowercaseNames(entry.text, 'other').length === 0) {
      return [{ file: ALLOW_FILE, reason: `${where} holds no lowercase "nett" that needs allowing` }];
    }
    if (!isChecked(entry.path)) {
      return [{ file: ALLOW_FILE, reason: `${where}: the check does not read that file` }];
    }
    return [];
  });
}

/**
 * Every lowercase product name in the files that the allow list does not cover, then every allow
 * entry that covered nothing (stale: the line changed or went away).
 */
export function checkFiles(files: readonly SourceFile[], entries: readonly AllowedLine[]): Finding[] {
  const used = new Set<AllowedLine>();
  const findings: Finding[] = [];
  for (const file of files) {
    const own = entries.filter((entry) => entry.path === file.path);
    for (const use of findLowercaseNames(file.text, fileKind(file.path))) {
      const entry = own.find((candidate) => allows(candidate, use));
      if (entry === undefined) {
        findings.push({ file: file.path, line: use.line, column: use.column, reason: USE_REASON });
      } else {
        used.add(entry);
      }
    }
  }
  const stale = entries
    .filter((entry) => !used.has(entry))
    .map((entry) => ({
      file: ALLOW_FILE,
      reason: `${entry.path}: ${JSON.stringify(entry.text)} allows nothing any more: delete the entry`,
    }));
  return [...findings, ...stale];
}

/** The checked files git tracks under `root`, read from the working tree. */
export async function readCheckedFiles(root: string): Promise<SourceFile[]> {
  // No shell: git lists the index NUL-separated, so no file name is ever split or glob-expanded.
  // oxlint-disable-next-line node/no-sync -- one git call in a CLI entry point
  const listed = execFileSync('git', ['ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const files = listed.split('\u0000').filter((file) => file !== '' && isChecked(file));
  const read = await Promise.all(
    files.map(async (file) => {
      try {
        return { path: file, text: await readFile(path.join(root, file), 'utf8') };
      } catch (error) {
        // Deleted in the working tree but still in the index: there is no text left to check.
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
        throw error;
      }
    }),
  );
  return read.filter((file) => file !== null);
}

const ANNOTATION_TITLE = 'Product name';

/** One annotation per finding, pinned to its file and line, with `file:line` in the text for the log. */
export function annotate(finding: Finding): string {
  const where = finding.line === undefined ? finding.file : `${finding.file}:${finding.line}`;
  return errorAnnotation(ANNOTATION_TITLE, `${where}: ${finding.reason}`, finding);
}

function write(line: string): void {
  process.stdout.write(`${line}\n`);
}

async function main(): Promise<number> {
  const files = await readCheckedFiles(process.cwd());
  if (files.length === 0) {
    write(errorAnnotation(ANNOTATION_TITLE, 'no files to check: run this from the repo root'));
    return 1;
  }
  const findings = [...invalidEntries(ALLOWED_LINES), ...checkFiles(files, ALLOWED_LINES)];
  write(`checked ${files.length} file(s) for a lowercase "nett": ${findings.length} finding(s)`);
  for (const finding of findings) write(annotate(finding));
  return findings.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  try {
    // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
    process.exitCode = await main();
  } catch (error) {
    // Fail closed: a check that cannot read the files must not pass them.
    write(
      errorAnnotation(
        ANNOTATION_TITLE,
        `could not check: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
    process.exitCode = 1;
  }
}
