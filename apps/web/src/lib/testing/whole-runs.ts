/**
 * The text of every run that never breaks inside `root`: the amounts MoneyProse keeps on one line
 * (components/nett/money-prose.tsx). Tests of each surface that shows a sentence with amounts.
 */
export function wholeRuns(root: ParentNode): (string | null)[] {
  return [...root.querySelectorAll('span.whitespace-nowrap')].map((el) => el.textContent);
}
