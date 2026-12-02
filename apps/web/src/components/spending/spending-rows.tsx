import { formatMoney } from '@nett/core/money.ts';
import type { SpendingReport } from '@nett/server/contracts.ts';
import { SpendingBar } from '@/components/home/spending-bar';
import { Amount } from '@/components/nett/amount';
import { spendingSummary } from '@/lib/format/spending';

/** Every group, largest first. Only capped groups get a bar. */
export function SpendingRows({ report }: { report: SpendingReport }) {
  const { rows } = spendingSummary(report, report.groups.length);
  return (
    <ul className="flex flex-col divide-y rounded-lg border bg-card">
      {rows.map((row) => (
        <li key={row.key} className="flex flex-col gap-1.5 px-4 py-3">
          <span className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate font-medium">{row.label}</span>
            <Amount value={row.total} />
          </span>
          <span className="text-sm text-subtle">
            {row.count} {row.count === 1 ? 'payment' : 'payments'}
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
        </li>
      ))}
    </ul>
  );
}
