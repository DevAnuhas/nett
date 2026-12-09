import { SectionHeader } from '@/components/nett/section-header';
import { recurringDecisionAction } from '@/lib/actions/recurring';
import { loadRecurringCharges } from '@/lib/data/recurring';
import { getViewer } from '@/lib/data/viewer';
import { RecurringCard } from './recurring-card';

export async function RecurringSuggestions() {
  const [result, viewer] = await Promise.all([loadRecurringCharges(), getViewer()]);
  if (!result.ok || result.data.suggestions.length === 0) return null;
  return (
    <section aria-labelledby="recurring-suggestions">
      {/* Focus comes here after the last of several cards is decided (D-115). */}
      <SectionHeader id="recurring-suggestions" title="Possible recurring charges" focusable />
      <ul className="flex flex-col gap-3">
        {result.data.suggestions.map((suggestion) => (
          <RecurringCard
            key={suggestion.seriesId}
            suggestion={suggestion}
            today={viewer.today}
            decide={recurringDecisionAction}
          />
        ))}
      </ul>
    </section>
  );
}
