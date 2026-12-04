import { EmptyState } from '@/components/nett/empty-state';
import { ErrorState } from '@/components/nett/error-state';
import { loadPeople } from '@/lib/data/people';
import { loadPlan } from '@/lib/data/plan';
import { loadPickerData } from '@/lib/data/questions';
import type { MoneyPlaceOption } from '@/lib/data/types';
import { getViewer } from '@/lib/data/viewer';
import { PersonRow } from './person-row';
import { SharedBills } from './shared-bills';

const NO_PLACES: MoneyPlaceOption[] = [];

export async function PeopleContent() {
  const [people, picker, plan, viewer] = await Promise.all([
    loadPeople(),
    loadPickerData(),
    loadPlan(),
    getViewer(),
  ]);
  const accounts = picker.ok ? picker.data.accounts : NO_PLACES;
  return (
    <div className="flex flex-col gap-[var(--nett-section-gap)]">
      {!people.ok && <ErrorState error={people.error} />}
      {people.ok && people.data.length === 0 && (
        <EmptyState title="No one yet">
          Add the people you split bills with or lend to. nett keeps track of who owes whom, to the cent.
        </EmptyState>
      )}
      {people.ok && people.data.length > 0 && (
        <ul aria-label="People" className="flex flex-col divide-y rounded-lg border bg-card">
          {people.data.map((person) => (
            <PersonRow
              key={person.personId}
              person={person}
              accounts={accounts}
              today={viewer.today}
              timeZone={viewer.timeZone}
            />
          ))}
        </ul>
      )}
      {plan.ok ? <SharedBills bills={plan.data.sharedBills} /> : null}
    </div>
  );
}
