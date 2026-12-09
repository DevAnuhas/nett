/**
 * Test hygiene under vitest's `isolate: false`: a test that opens a sheet, picker or confirmation
 * must let Radix give focus back before the next test starts, or that late focus move lands in the
 * next test. This finds each top-level describe block of a test file that may open one but whose
 * afterEach never settles focus. Pure.
 *
 * A block may open one when it, or the shared code above the first block, calls `stubViewport(`,
 * renders a sheet or picker (`ConfirmSheet`, `ResponsiveSheet`, `ChoicePopup`, `Select`,
 * `DatePicker`, `InstitutionPicker`), or looks one up by role (`dialog`, `alertdialog`, `listbox`),
 * which catches components that open a sheet of their own. It settles focus when an afterEach in it
 * calls `afterSheetTest`, `focusReturned` or `sheetsClosed`, or a function of the file's own that
 * does (void-focus's `allSheetsClosed`). Each block is judged on its own, so one that settles never
 * excuses another in the same file that leaks.
 */
import { lineAt, stripComments } from './native-controls';

export interface UnsettledBlock {
  /** 1-based line of the block's describe (1 for a file with no describe). */
  line: number;
  /** The describe's title, or "(file)" for top-level tests. */
  title: string;
  /** The first sign that it opens something. */
  opens: string;
}

const OPENS =
  /\bstubViewport\(|<(?:ConfirmSheet|ResponsiveSheet|ChoicePopup|Select|DatePicker|InstitutionPicker)\b|ByRole\(\s*(?<quote>['"])(?:dialog|alertdialog|listbox)\k<quote>/u;

const SETTLES = /\b(?:afterSheetTest|focusReturned|sheetsClosed)\b/u;

/** A describe at the top level of the file: a line that starts with it. */
const TOP_LEVEL_DESCRIBE = /^describe\b/gmu;

/** The first string literal from `from` on: a describe's title. */
const TITLE = /(?<quote>['"`])(?<title>(?:(?!\k<quote>)[^\\]|\\.)*)\k<quote>/u;

/**
 * The text from the bracket at `start` (`(` or `{`) to the one that closes it, outside strings: a
 * call's arguments, or a function's body.
 */
function balanced(code: string, start: number): string {
  const open = code[start];
  const close = open === '(' ? ')' : '}';
  let depth = 0;
  for (let i = start; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      i += 1;
      while (i < code.length && code[i] !== quote) {
        if (code[i] === '\\') i += 1;
        i += 1;
      }
    } else if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return code.slice(start, i + 1);
    }
  }
  return code.slice(start);
}

/** The file's own functions (`function name(…) {…}`) whose body settles focus. */
function settlingHelpers(code: string): string[] {
  return [...code.matchAll(/\bfunction\s+(?<name>\w+)\s*\(/gu)].flatMap((match) => {
    const params = balanced(code, match.index + match[0].length - 1);
    const bodyStart = code.indexOf('{', match.index + match[0].length - 1 + params.length);
    const name = match.groups?.name ?? '';
    return bodyStart !== -1 && SETTLES.test(balanced(code, bodyStart)) ? [name] : [];
  });
}

/** Whether any afterEach in `block` settles focus, itself or through one of `helpers`. */
function settles(block: string, helpers: readonly string[]): boolean {
  const calls = helpers.length === 0 ? null : new RegExp(`\\b(?:${helpers.join('|')})\\(`, 'u');
  return [...block.matchAll(/\bafterEach\(/gu)].some((match) => {
    const args = balanced(block, match.index + match[0].length - 1);
    return SETTLES.test(args) || (calls?.test(args) ?? false);
  });
}

/** Every top-level describe block in one test file's source that may open a sheet and never settles focus. */
export function findUnsettledSheetTests(source: string): UnsettledBlock[] {
  const code = stripComments(source);
  const starts = [...code.matchAll(TOP_LEVEL_DESCRIBE)].map((match) => match.index);
  const blocks =
    starts.length === 0
      ? [{ start: 0, end: code.length, title: '(file)' }]
      : starts.map((start, i) => ({
          start,
          end: starts[i + 1] ?? code.length,
          title: TITLE.exec(code.slice(start))?.groups?.title ?? '',
        }));
  const shared = starts.length === 0 ? '' : code.slice(0, starts[0]);
  const helpers = settlingHelpers(code);
  return blocks.flatMap(({ start, end, title }) => {
    const block = code.slice(start, end);
    const opens = OPENS.exec(shared)?.[0] ?? OPENS.exec(block)?.[0];
    if (opens === undefined || settles(block, helpers)) return [];
    return [{ line: starts.length === 0 ? 1 : lineAt(code, start), title, opens }];
  });
}
