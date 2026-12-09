/**
 * The owner's look rule (9 Dec 2026): headings, and labels used as headings, are ink with real
 * weight, never small grey sub-headings (they read as the generic look he dislikes). This finds a
 * heading element (h1–h6, a table's th, a fieldset's legend, a menu's label) whose own classes make
 * it grey, in TSX/JSX source. Pure.
 *
 * Over the whole file, because the formatter wraps an element's attributes onto the next lines. A
 * heading that inherits grey from a wrapper, or takes its classes from a variable, needs review.
 */
import { stripComments } from './native-controls';

export interface GreyHeading {
  /** 1-based line in the file. */
  line: number;
  /** The element found. */
  element: string;
}

const GREY_HEADING =
  /<(?<element>h[1-6]|th|legend|DropdownMenuLabel)\b[^>]*?\bclassName=\{?["'`][^"'`]*\b(?:text-muted-foreground|text-subtle)\b/gu;

function lineAt(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i += 1) if (source[i] === '\n') line += 1;
  return line;
}

/** Every heading in one file's source whose own classes make it grey, in line order. */
export function findGreyHeadings(source: string): GreyHeading[] {
  const code = stripComments(source);
  return [...code.matchAll(GREY_HEADING)].map((match) => ({
    line: lineAt(code, match.index),
    element: match.groups?.element ?? '',
  }));
}
