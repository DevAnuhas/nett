import type { Money } from '@nett/core/types.ts';
import { Amount } from '@/components/nett/amount';

/**
 * Under a capped category: "Of a Rs 25,000.00 cap", or "Over the Rs 25,000.00 cap" in the
 * attention colour. The cap is an Amount, so it stays on one line however narrow the row.
 */
export function CapLine({ limit, over }: { limit: Money; over: boolean }) {
  return (
    <span className={over ? 'text-sm font-medium text-attention' : 'text-sm text-subtle'}>
      {over ? 'Over the ' : 'Of a '}
      <Amount value={limit} size="sm" className={over ? undefined : 'font-normal'} /> cap
    </span>
  );
}
