import { Amount } from '@/components/nett/amount';
import { SectionHeader } from '@/components/nett/section-header';
import { loadRecurringCharges } from '@/lib/data/recurring';
import { getViewer } from '@/lib/data/viewer';
import { cadenceLabel, expectedLine } from '@/lib/format/recurring';

/** Recurring charges the owner confirmed, in the iPhone app's words. */
export async function RecurringSection() {
  const [result, viewer] = await Promise.all([loadRecurringCharges(), getViewer()]);
  if (!result.ok || result.data.confirmed.length === 0) return null;
  return (
    <section id="recurring" aria-labelledby="recurring-title">
      <SectionHeader id="recurring-title" title="Recurring charges" />
      <ul className="flex flex-col divide-y rounded-lg border bg-card">
        {result.data.confirmed.map((charge) => (
          <li key={charge.seriesId} className="grid gap-1 p-4">
            <h3 className="font-medium break-words">{charge.merchant}</h3>
            <p className="text-sm">
              <Amount value={charge.amount} size="sm" className="font-normal" /> ·{' '}
              {cadenceLabel(charge.cadence)}
            </p>
            <p className="text-sm text-muted-foreground">{expectedLine(charge.nextExpected, viewer.today)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
