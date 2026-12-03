/**
 * PR titles become the squash commit subjects on main, so each must read
 * `type(scope): description` (docs/workflows/pull-requests.md). validatePrTitle is pure and says
 * what is wrong in one sentence; the workflow (.github/workflows/pr-title.yml) runs this file.
 *
 * Usage: PR_TITLE='docs(workflows): add pull request guide' [PR_NUMBER=31] bun scripts/ci/pr-title.ts
 * The title arrives only through PR_TITLE, never through a shell command line: a PR title is
 * text anyone opening a PR controls. PR_NUMBER sizes the " (#N)" GitHub appends on squash.
 */
import { COMMIT_SCOPES, COMMIT_TYPES } from './commit-scopes.ts';

/** The longest subject on main, counting the " (#N)" GitHub appends to the PR title on squash. */
export const MAX_SUBJECT_LENGTH = 72;

/** A local check has no PR number yet, so it assumes " (#NNN)": PR numbers stay below 1000 for a long time. */
export const UNKNOWN_PR_NUMBER = 999;

export type PrTitleResult = { readonly ok: true } | { readonly ok: false; readonly reason: string };

const SCOPES_FILE = 'scripts/ci/commit-scopes.ts';
const SHAPE = 'type(scope): description, e.g. "fix(parsers): read alerts that carry two amounts"';
const ONE_SCOPE = 'one scope only: pick the area the change is mostly about';
const TYPES: ReadonlySet<string> = new Set(COMMIT_TYPES);
const SCOPES: ReadonlySet<string> = new Set(COMMIT_SCOPES);

/**
 * Loose on purpose: it accepts near misses (uppercase, a misplaced !, two scope groups, stray
 * spaces around the colon) so each can be refused with its own reason below.
 */
const HEADER =
  /^(?<type>[A-Za-z]+)(?<earlyBang>!?)(?<scopes>(?:\([^()]*\))*)!?(?<separator>\s*:\s*)(?<description>.*)$/u;

const GRAPHEMES = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** Characters as a reader counts them: an emoji, a flag or a Sinhala letter with its vowel sign is one. */
export function characterCount(text: string): number {
  let count = 0;
  for (const _ of GRAPHEMES.segment(text)) count += 1;
  return count;
}

function fail(reason: string): PrTitleResult {
  return { ok: false, reason };
}

function checkType(type: string): string | null {
  const lower = type.toLowerCase();
  if (!TYPES.has(lower)) return `unknown type "${type}"; use one of: ${COMMIT_TYPES.join(', ')}`;
  if (type !== lower) return `the type must be lowercase: "${lower}", not "${type}"`;
  return null;
}

function checkScope(scopes: string, earlyBang: string): string | null {
  if (scopes === '') return `missing scope: write ${SHAPE}; scopes are in ${SCOPES_FILE}`;
  if (earlyBang !== '') return 'put the ! after the scope: type(scope)!: description';
  if (scopes.split('(').length > 2) return ONE_SCOPE;
  const scope = scopes.slice(1, -1);
  if (scope.trim() === '') return 'the scope is empty';
  if (scope.trim() !== scope) return 'no spaces inside the parentheses: type(scope): description';
  if (/[\s,/|&+]/u.test(scope)) return ONE_SCOPE;
  const lower = scope.toLowerCase();
  if (!SCOPES.has(lower)) {
    return `unknown scope "${scope}"; add it to ${SCOPES_FILE} or use one of: ${COMMIT_SCOPES.join(', ')}`;
  }
  if (scope !== lower) return `the scope must be lowercase: "${lower}", not "${scope}"`;
  return null;
}

function checkDescription(separator: string, description: string): string | null {
  if (description === '') return 'the description is empty';
  if (separator !== ': ') {
    return 'write one space after the colon and none before it: type(scope): description';
  }
  if (description.endsWith('.')) return 'drop the trailing period';
  if (/\(#\d+\)$/u.test(description)) return 'leave out "(#N)": GitHub adds the PR number when it squashes';
  return null;
}

/** What GitHub appends to the PR title when it squashes the PR into one commit on main. */
export function squashSuffix(prNumber: number): string {
  return ` (#${prNumber})`;
}

/** The PR number in PR_NUMBER, or UNKNOWN_PR_NUMBER when it is missing or not a PR number. */
export function parsePrNumber(value: string | undefined): number {
  const number = Number(value);
  return value !== undefined && /^[1-9]\d*$/u.test(value) && Number.isSafeInteger(number)
    ? number
    : UNKNOWN_PR_NUMBER;
}

/** Whether a PR title reads `type(scope): description`, and if not, why. */
export function validatePrTitle(title: string, prNumber: number = UNKNOWN_PR_NUMBER): PrTitleResult {
  if (title.trim() === '') return fail('the title is empty');
  if (/\p{Cc}/u.test(title)) return fail('the title contains a control character such as a newline or tab');
  if (title.trim() !== title) return fail('the title starts or ends with whitespace');
  if (/^Merge (?:pull request|branch|remote-tracking branch)\b/u.test(title)) {
    return fail(`a merge commit subject is not a PR title; write ${SHAPE}`);
  }
  if (title.startsWith('Revert "')) {
    return fail('write a revert as revert(scope): description, not GitHub\'s default Revert "…" title');
  }

  const groups = HEADER.exec(title)?.groups;
  if (groups === undefined) return fail(`the title must read ${SHAPE}`);
  const { type = '', earlyBang = '', scopes = '', separator = '', description = '' } = groups;
  const problem =
    checkType(type) ?? checkScope(scopes, earlyBang) ?? checkDescription(separator, description);
  if (problem !== null) return fail(problem);

  const length = characterCount(title);
  const suffix = squashSuffix(prNumber);
  const maxLength = MAX_SUBJECT_LENGTH - characterCount(suffix);
  if (length > maxLength) {
    return fail(
      `the title is ${length} characters; keep it to ${maxLength} or fewer, so that with "${suffix.trim()}" ` +
        `added on squash the subject on main stays within ${MAX_SUBJECT_LENGTH}`,
    );
  }
  return { ok: true };
}

/** The workflow command that puts a failure on the PR, its message escaped as GitHub requires. */
export function errorAnnotation(reason: string): string {
  const message = reason.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
  return `::error title=PR title::${message}`;
}

if (import.meta.main) {
  const title = process.env.PR_TITLE ?? '';
  const result = validatePrTitle(title, parsePrNumber(process.env.PR_NUMBER));
  // JSON keeps the echoed title on one line that cannot start a workflow command.
  process.stdout.write(`PR title ${JSON.stringify(title)}\n`);
  if (result.ok) {
    process.stdout.write('ok: type(scope): description\n');
  } else {
    process.stdout.write(`${errorAnnotation(result.reason)}\n`);
    process.exitCode = 1;
  }
}
