import type { HoldingView } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { Chip } from '@/components/nett/chip';
import { MoneyProse } from '@/components/nett/money-prose';
import { NameAmountRow } from '@/components/nett/name-amount-row';
import { SectionHeader } from '@/components/nett/section-header';
import { daysBetween } from '@/lib/format/dates';
import { PriceForm } from './forms/price-form';
import { PlanSheet } from './plan-sheet';

/** What your investments are worth today, and what needs a fresh price. */
export function HoldingsSection({ holdings, today }: { holdings: HoldingView[]; today: string }) {
  return (
    <section id="holdings" aria-labelledby="holdings-title" className="scroll-mt-6">
      <SectionHeader id="holdings-title" title="Holdings" />
      {holdings.length === 0 ? (
        <p className="text-muted-foreground">
          No holdings. Money-market funds, fixed deposits and assets appear here.
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {holdings.map((h) => (
            <li key={h.id} className="flex flex-col gap-1.5 p-4">
              <NameAmountRow>
                <span className="font-medium">{h.name}</span>
                <Amount value={h.value} size="lg" />
              </NameAmountRow>
              <NameAmountRow className="text-sm">
                <span className="text-subtle">
                  <MoneyProse text={h.detail} />
                </span>
                <Amount value={h.gain} sign="always" size="sm" />
              </NameAmountRow>
              <span className="flex flex-wrap items-center gap-2">
                {h.priceStale && h.priceAsOf !== null ? (
                  <Chip kind="attention">Price is {daysBetween(h.priceAsOf, today)} days old</Chip>
                ) : null}
                {h.daysToMaturity === null ? null : <Chip>Matures in {h.daysToMaturity} days</Chip>}
                {h.kind === 'mmf' ? (
                  <PlanSheet trigger="Update price" title={`Price for ${h.name}`} variant="ghost">
                    <PriceForm holdingId={h.id} today={today} />
                  </PlanSheet>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
