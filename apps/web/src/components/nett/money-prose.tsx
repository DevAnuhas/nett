import type { ReactNode } from 'react';
import { amountRuns } from '@/lib/format/amount-runs';

/**
 * A sentence that may carry amounts, as text the server wrote ("8,823 units at Rs 35.4554"): each
 * amount stays on one line, the words around it wrap as usual. The text is unchanged, so what is
 * read and searched for is exactly the sentence. Where the page composes the sentence itself, it
 * puts an Amount in it instead.
 */
export function MoneyProse({ text }: { text: string }) {
  const nodes: ReactNode[] = [];
  let offset = 0;
  for (const run of amountRuns(text)) {
    nodes.push(
      run.amount ? (
        // Keyed by where the run starts: the same amount can appear twice in one sentence.
        <span key={offset} className="whitespace-nowrap">
          {run.text}
        </span>
      ) : (
        run.text
      ),
    );
    offset += run.text.length;
  }
  return nodes;
}
