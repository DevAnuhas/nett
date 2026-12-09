/**
 * Tests of each surface that shows a sentence with amounts (components/nett/money-prose.tsx): the
 * runs kept whole on one line, and the element that holds the whole sentence.
 */
import { screen } from '@testing-library/react';

/**
 * The text of each run kept whole on one line (MoneyProse's `span.whitespace-nowrap`), in order:
 * what a test reads to know an amount cannot break after "Rs".
 */
export function wholeRuns(root: ParentNode): (string | null)[] {
  return [...root.querySelectorAll('span.whitespace-nowrap')].map((el) => el.textContent);
}

/**
 * The element of `tag` ('P', 'SPAN') whose whole text is `text`. An amount inside it is its own
 * run, so the sentence is split across text nodes that a plain text match would not join.
 */
export function byWholeText(tag: string, text: string): HTMLElement {
  return screen.getByText((_, el) => el !== null && el.tagName === tag && el.textContent === text);
}
