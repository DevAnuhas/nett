import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { formatMoney } from '@nett/core/money.ts';
import { Amount } from '@/components/nett/amount';
import type { SpendingRow as SpendingRowData } from '@/lib/format/spending';
import { SpendingBar } from './spending-bar';

/** One category this cycle: its total, its cap if it has one, and a way into its transactions. */
export function SpendingRow({ row }: { row: SpendingRowData }) {
  return (
    <Link
      href={`/timeline?category=${row.key}`}
      className="-mx-2 flex min-h-11 items-center gap-2 rounded-md px-2 py-1.5 transition-colors hover:bg-muted active:bg-muted pointer-fine:min-h-9"
    >
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-1.5">
        <span className="flex items-baseline justify-between gap-3">
          <span className="truncate font-medium">{row.label}</span>
          <Amount value={row.total} />
        </span>
        {row.cap === null ? null : (
          <>
            <SpendingBar fill={row.cap.fill} over={row.cap.over} />
            <span className={row.cap.over ? 'text-sm font-medium text-attention' : 'text-sm text-subtle'}>
              {row.cap.over ? 'Over the ' : 'Of a '}
              {formatMoney(row.cap.limit)} cap
            </span>
          </>
        )}
      </span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-subtle" />
    </Link>
  );
}
