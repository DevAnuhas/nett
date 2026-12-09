import Link from 'next/link';
import type { ImportResult } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { MoneyProse } from '@/components/nett/money-prose';
import { Button } from '@/components/ui/button';
import { formatPeriod } from '@/lib/format/dates';
import { heldExplanation } from '@/lib/import/result';
import { ImportHeading } from './import-heading';

/** "Held: Rs 1,250.00 doesn't add up": nothing was changed; here is the row, the amounts, the fix. */
export function HeldResult({
  result,
  today,
  learningOn = false,
}: {
  result: ImportResult;
  today: string;
  /** Learning formats is on: a held learned file also offers to learn its layout again. */
  learningOn?: boolean;
}) {
  const e = heldExplanation(result, today);
  const period =
    result.periodStart === null || result.periodEnd === null
      ? null
      : formatPeriod(result.periodStart, result.periodEnd, today);
  return (
    <div className="flex flex-col gap-8">
      <ImportHeading glyph="mismatch" title={e.title} attention>
        <p>Here’s why. Nothing in your ledger was changed.</p>
        {result.account === null && period === null ? null : (
          <p className="text-sm text-subtle">
            {result.account?.name ?? 'Unknown account'}
            {period === null ? '' : `, ${period}`}
          </p>
        )}
      </ImportHeading>
      <section
        aria-labelledby="why"
        className="flex flex-col gap-4 rounded-lg border border-destructive/30 bg-card p-4 md:p-5"
      >
        <h2 id="why" className="sr-only">
          Why it was held
        </h2>
        <p>
          <MoneyProse text={e.why} />
        </p>
        {e.facts.length === 0 ? null : (
          <dl className="flex flex-col gap-2.5 border-t pt-4">
            {e.facts.map((fact) => (
              <div
                key={`${fact.label}-${typeof fact.value === 'string' ? fact.value : fact.value.minor}`}
                className="flex items-baseline justify-between gap-3"
              >
                <dt
                  className={fact.emphasis === true ? 'font-medium text-attention' : 'text-muted-foreground'}
                >
                  {fact.label}
                </dt>
                <dd className="text-right">
                  {typeof fact.value === 'string' ? (
                    <span className="text-sm">{fact.value}</span>
                  ) : (
                    <Amount
                      value={fact.value}
                      size={fact.emphasis === true ? 'xl' : 'lg'}
                      tone={fact.emphasis === true ? 'attention' : 'neutral'}
                    />
                  )}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>
      <section aria-labelledby="next-step" className="flex flex-col gap-2">
        <h2 id="next-step" className="text-lg font-semibold">
          What to do
        </h2>
        <p className="max-w-prose text-muted-foreground">
          <MoneyProse text={e.nextStep} />
        </p>
      </section>
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link href="/import">{e.action}</Link>
        </Button>
        {learningOn && e.relearn === true ? (
          <Button asChild variant="outline">
            <Link href="/import">Choose the file again to learn its layout</Link>
          </Button>
        ) : null}
        <Button asChild variant="outline">
          <Link href="/">Back to Home</Link>
        </Button>
      </div>
    </div>
  );
}
