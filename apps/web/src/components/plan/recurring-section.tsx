import { formatMoney } from '@nett/core/money.ts';
import { SectionHeader } from '@/components/nett/section-header';
import { loadRecurringCharges } from '@/lib/data/recurring';

export async function RecurringSection() {
  const result = await loadRecurringCharges();
  if (!result.ok || result.data.confirmed.length === 0) return null;
  return (
    <section id="recurring" aria-labelledby="recurring-title">
      <SectionHeader id="recurring-title" title="Recurring charges" />
      <ul className="flex flex-col divide-y rounded-lg border bg-card">
        {result.data.confirmed.map((charge) => (
          <li key={charge.seriesId} className="grid gap-1 p-4">
            <h3 className="font-medium">{charge.merchant}</h3>
            <p className="text-sm">
              {formatMoney(charge.amount)} · {charge.cadence}
            </p>
            <p className="text-sm text-muted-foreground">
              {charge.nextExpected === null
                ? 'Waiting for the next charge'
                : `Expected around ${charge.nextExpected}`}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
