/**
 * The native-control guard (UI run 6, D-054). nett draws its own controls (Select, DatePicker,
 * Switch, Segmented); the browser's own look differs per OS, ignores the theme, and on phones
 * opens system pickers nett cannot style or test. This finds them in TSX/JSX source. Pure.
 */

export interface NativeControl {
  /** 1-based line in the file. */
  line: number;
  /** What was found, and what to use instead. */
  control: string;
}

const NATIVE_TYPES = 'date|datetime-local|time|month|week|checkbox|radio|range|color';

const RULES: readonly { control: string; pattern: RegExp }[] = [
  { control: '<select>: use Select', pattern: /<select[\s>/]/u },
  { control: '<option>: use Select', pattern: /<option[\s>/]/u },
  { control: '<datalist>: use Select with a search', pattern: /<datalist[\s>/]/u },
  { control: '<progress> or <meter>: draw the bar', pattern: /<(?:progress|meter)[\s>/]/u },
  {
    control:
      'a native date, time, checkbox, radio, range or colour input: use DatePicker, Switch or Segmented',
    pattern: new RegExp(String.raw`\btype=(?:\{\s*)?["'\u0060](?:${NATIVE_TYPES})["'\u0060]`, 'u'),
  },
  {
    control: 'Radix Select (components/ui/select): use Select from components/nett/select',
    pattern: /from\s+["']@\/components\/ui\/select["']/u,
  },
];

/** Blanks out comments, keeping every newline so line numbers still match the file. */
export function stripComments(source: string): string {
  return source
    .replaceAll(/\/\*[\s\S]*?\*\//gu, (block) => block.replaceAll(/[^\n]/gu, ' '))
    .replaceAll(/(?<before>^|[^:"'\u0060\\])\/\/.*$/gmu, '$<before>');
}

/** Every native control in one file's source. */
export function findNativeControls(source: string): NativeControl[] {
  return stripComments(source)
    .split('\n')
    .flatMap((text, index) =>
      RULES.filter((rule) => rule.pattern.test(text)).map((rule) => ({
        line: index + 1,
        control: rule.control,
      })),
    );
}
