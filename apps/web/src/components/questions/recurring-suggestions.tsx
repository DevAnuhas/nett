import { SectionHeader } from '@/components/nett/section-header';
import { loadRecurringCharges } from '@/lib/data/recurring';
import { RecurringCard } from './recurring-card';

export async function RecurringSuggestions() {
  const result = await loadRecurringCharges();
  if (!result.ok || result.data.suggestions.length === 0) return null;
  return (
    <section aria-labelledby="recurring-suggestions">
      <SectionHeader id="recurring-suggestions" title="Possible recurring charges" />
      <ul className="flex flex-col gap-3">
        {result.data.suggestions.map((suggestion) => (
          <RecurringCard key={suggestion.seriesId} suggestion={suggestion} />
        ))}
      </ul>
    </section>
  );
}
