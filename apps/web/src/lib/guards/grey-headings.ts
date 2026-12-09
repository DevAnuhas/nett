/**
 * The owner's look rule (9 Dec 2026): headings, and labels used as headings, are ink with real
 * weight in sentence case, never small grey text or letter-spaced capitals (they read as the
 * generic look he dislikes). This finds a heading element whose own opening tag makes it grey, all
 * capitals, capitalised or widely tracked, in TSX/JSX source. Pure.
 *
 * Headings: h1–h6, a table's th, a fieldset's legend, a menu's label, and the card, sheet, dialog,
 * drawer, confirmation, field, empty-state, alert, popover and list item titles and legends.
 *
 * It reads the whole opening tag, however the formatter wrapped it and wherever the class sits
 * (`cn(…)`, a ternary, a template, after an arrow function). A heading that inherits grey from a
 * wrapper, or takes its classes from a variable defined elsewhere, needs review.
 */
import { lineAt, stripComments } from './native-controls';

export interface GreyHeading {
  /** 1-based line in the file. */
  line: number;
  /** The element found. */
  element: string;
  /** The class that breaks the rule. */
  look: string;
}

const HEADING =
  /<(?<element>h[1-6]|th|legend|DropdownMenuLabel|CardTitle|SheetTitle|DialogTitle|DrawerTitle|AlertDialogTitle|FieldLegend|FieldTitle|EmptyTitle|AlertTitle|PopoverTitle|ItemTitle)(?![\w.-])/gu;

/**
 * Grey text, capitals (all, or each word's first letter), or wide letter-spacing, as a whole class
 * (`md:uppercase` counts). Arbitrary tracking counts when it widens (`tracking-[0.2em]`, `[2px]`);
 * tight or zero tracking (`tracking-[-0.04em]`) is fine on a heading, as `tracking-tight` is.
 */
const LOOK =
  /(?<![\w-])(?<look>text-muted-foreground|text-subtle|uppercase|capitalize|tracking-wide(?:r|st)?|tracking-\[(?:\d*\.)?\d*[1-9][^\]]*\])(?![\w-])/u;

/** The index of the quote that closes the string opening at `start`. */
function stringEnd(code: string, start: number): number {
  const quote = code[start];
  let i = start + 1;
  while (i < code.length && code[i] !== quote) {
    if (code[i] === '\\') i += 1;
    i += 1;
  }
  return i;
}

/**
 * Where the opening tag that continues at `from` ends: just past the first `>` outside braces,
 * strings and templates. So `=>`, `a > b` in an expression, `>` in a string and JSX passed as a
 * prop all stay inside the tag. An apostrophe in JSX text passed as a prop reads as a string start
 * and can carry the scan past the tag: that errs towards a finding, which then needs review.
 */
function tagEnd(code: string, from: number): number {
  const stack: ('code' | 'template')[] = [];
  for (let i = from; i < code.length; i += 1) {
    const ch = code[i];
    if (stack.at(-1) === 'template') {
      if (ch === '\\') i += 1;
      else if (ch === '`') stack.pop();
      else if (ch === '$' && code[i + 1] === '{') {
        stack.push('code');
        i += 1;
      }
    } else if (ch === '"' || ch === "'") i = stringEnd(code, i);
    else if (ch === '`') stack.push('template');
    else if (ch === '{') stack.push('code');
    else if (ch === '}') stack.pop();
    else if (ch === '>' && stack.length === 0) return i + 1;
  }
  return code.length;
}

/** Every heading in one file's source whose own opening tag breaks the look rule, in line order. */
export function findGreyHeadings(source: string): GreyHeading[] {
  const code = stripComments(source);
  return [...code.matchAll(HEADING)].flatMap((match) => {
    const tag = code.slice(match.index, tagEnd(code, match.index + match[0].length));
    const look = LOOK.exec(tag)?.groups?.look;
    return look === undefined
      ? []
      : [{ line: lineAt(code, match.index), element: match.groups?.element ?? '', look }];
  });
}
