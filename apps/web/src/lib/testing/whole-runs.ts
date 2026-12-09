/**
 * The text of each run kept whole on one line (MoneyProse's `span.whitespace-nowrap`), in order:
 * what a test reads to know an amount cannot break after "Rs".
 */
export function wholeRuns(root: ParentNode): (string | null)[] {
  return [...root.querySelectorAll('span.whitespace-nowrap')].map((el) => el.textContent);
}
