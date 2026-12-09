/**
 * The native-control guard (UI run 6, D-054). Nett draws its own controls (Select, DatePicker,
 * Switch, Segmented); the browser's own look differs per OS, ignores the theme, and on phones
 * opens system pickers Nett cannot style or test. This finds them in TSX/JSX source. Pure.
 *
 * The patterns run over the whole file, not line by line, because the formatter wraps long
 * elements: `<select` then its attributes on the next lines. What a source scan cannot see is a
 * type held in a variable or a spread (`<input {...props} />`), or a control a library renders;
 * those need review.
 */

export interface NativeControl {
  /** 1-based line in the file. */
  line: number;
  /** What was found, and what to use instead. */
  control: string;
}

const NATIVE_TYPES = 'date|datetime-local|time|month|week|checkbox|radio|range|color';
const QUOTE = '["\'`]';

const RULES: readonly { control: string; pattern: RegExp }[] = [
  { control: '<select>: use Select', pattern: /<select[\s>/]/gu },
  { control: '<option>: use Select', pattern: /<option[\s>/]/gu },
  { control: '<datalist>: use Select with a search', pattern: /<datalist[\s>/]/gu },
  { control: '<progress> or <meter>: draw the bar', pattern: /<(?:progress|meter)[\s>/]/gu },
  {
    control:
      'a native date, time, checkbox, radio, range or colour input: use DatePicker, Switch or Segmented',
    // type="date", type = 'date', type={'date'} and type={cond ? 'date' : 'text'}.
    pattern: new RegExp(String.raw`\btype\s*=\s*(?:\{[^}]*?)?${QUOTE}(?:${NATIVE_TYPES})${QUOTE}`, 'gu'),
  },
  {
    control: 'Radix Select (components/ui/select): use Select from components/nett/select',
    pattern: /from\s+["'](?:@\/components\/ui\/select|@radix-ui\/react-select)["']/gu,
  },
  {
    control: 'Radix Select (radix-ui): use Select from components/nett/select',
    pattern: /import\s*\{[^}]*\bSelect\b[^}]*\}\s*from\s*["']radix-ui["']/gu,
  },
];

/**
 * Strings and comments in source order, so a comment marker inside a string (`accept="image/*"`,
 * a URL's `//`) is left alone. A `//` right after a colon is a URL in JSX text, not a comment.
 */
const STRINGS_AND_COMMENTS =
  /(?<text>"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|\/\*[\s\S]*?\*\/|(?<![:\\])\/\/[^\n]*/gu;

/** Blanks out comments, keeping every newline so line numbers still match the file. */
export function stripComments(source: string): string {
  return source.replaceAll(STRINGS_AND_COMMENTS, (match: string, text: string | undefined) =>
    text === undefined ? match.replaceAll(/[^\n]/gu, ' ') : match,
  );
}

/** The 1-based line of a character offset. */
export function lineAt(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i += 1) if (source[i] === '\n') line += 1;
  return line;
}

/** Every native control in one file's source, once per rule and line, in line order. */
export function findNativeControls(source: string): NativeControl[] {
  const code = stripComments(source);
  const found = RULES.flatMap((rule) => {
    const lines = new Set([...code.matchAll(rule.pattern)].map((match) => lineAt(code, match.index)));
    return [...lines].map((line) => ({ line, control: rule.control }));
  });
  return found.toSorted((a, b) => a.line - b.line);
}
