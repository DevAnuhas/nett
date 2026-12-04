import Link from 'next/link';
import type { ImportResult } from '@nett/server/contracts.ts';
import { Button } from '@/components/ui/button';
import { formatPeriod, formatShortDate } from '@/lib/format/dates';
import { summaryLines } from '@/lib/import/result';
import { cn } from '@/lib/utils';
import { BalanceSummary } from './balance-summary';
import { ImportHeading } from './import-heading';

/** "Reconciled to the cent": the period, opening to closing, and what the import did. */
export function ReconciledResult({ result, today }: { result: ImportResult; today: string }) {
  const lines = result.summary === null ? [] : summaryLines(result.summary);
  const questions = result.summary?.questionsRaised ?? 0;
  const period =
    result.periodStart === null || result.periodEnd === null
      ? null
      : formatPeriod(result.periodStart, result.periodEnd, today);
  return (
    <div className="flex flex-col gap-8">
      <ImportHeading glyph="verified" title="Reconciled to the cent">
        <p>
          {result.account?.name ?? 'Statement'}
          {period === null ? '' : `, ${period}`}. Every row adds up and your ledger now agrees with the bank.
        </p>
      </ImportHeading>
      {result.opening === null || result.closing === null ? null : (
        <BalanceSummary
          opening={result.opening}
          closing={result.closing}
          verifiedLabel={
            result.verifiedAsOf === null ? null : `Verified to ${formatShortDate(result.verifiedAsOf, today)}`
          }
        />
      )}
      {lines.length === 0 ? null : (
        <section aria-labelledby="what-happened" className="flex flex-col gap-3">
          <h2 id="what-happened" className="text-lg font-semibold">
            What happened
          </h2>
          <ul className="flex flex-col gap-2.5">
            {lines.map((line) => (
              <li key={line.key} className={cn('flex gap-3', line.attention && 'font-medium text-attention')}>
                <span
                  aria-hidden="true"
                  className={cn(
                    'mt-2 size-1.5 shrink-0 rounded-full',
                    line.attention ? 'bg-attention' : 'bg-border-strong',
                  )}
                />
                {line.text}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="flex flex-wrap gap-2">
        {questions > 0 ? (
          <Button asChild>
            <Link href="/questions">
              {questions === 1 ? 'Answer the question' : `Answer ${questions} questions`}
            </Link>
          </Button>
        ) : null}
        {result.account === null ? null : (
          <Button asChild variant={questions > 0 ? 'outline' : 'default'}>
            <Link href={`/timeline?account=${result.account.id}`}>See the transactions</Link>
          </Button>
        )}
        <Button asChild variant="outline">
          <Link href="/import">Import another</Link>
        </Button>
      </div>
    </div>
  );
}
