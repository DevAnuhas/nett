import type { PlanView } from '@nett/server/contracts.ts';
import { SectionHeader } from '@/components/nett/section-header';
import type { PlaceOption } from '@/lib/data/types';
import { SharedBillForm } from './forms/shared-bill-form';
import { PlanSheet } from './plan-sheet';

interface SharedBillsSectionProps {
  bills: PlanView['sharedBills'];
  categories: PlaceOption[];
  people: PlaceOption[];
}

export function SharedBillsSection({ bills, categories, people }: SharedBillsSectionProps) {
  const names = new Map(people.map((p) => [p.id, p.name]));
  return (
    <section id="shared-bills" aria-labelledby="shared-bills-title" className="scroll-mt-6">
      <SectionHeader id="shared-bills-title" title="Shared bills">
        <PlanSheet
          trigger="Add shared bill"
          title="Add a shared bill"
          description="Split automatically every time it appears."
        >
          <SharedBillForm categories={categories} people={people} />
        </PlanSheet>
      </SectionHeader>
      {bills.length === 0 ? (
        <p className="text-muted-foreground">
          No shared bills. Add one and Nett splits it every time, with who owes what.
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {bills.map((bill) => (
            <li key={bill.id} className="flex flex-col gap-0.5 p-4">
              <span className="flex items-baseline justify-between gap-3">
                <span className="font-medium">{bill.name}</span>
                <PlanSheet
                  trigger="Edit"
                  label={`Edit ${bill.name}`}
                  title="Edit shared bill"
                  variant="ghost"
                >
                  <SharedBillForm categories={categories} people={people} bill={bill} />
                </PlanSheet>
              </span>
              <span className="text-sm text-muted-foreground">
                When the description contains {bill.matchPattern}: you
                {bill.myWeight === 1 ? '' : ` x${bill.myWeight}`},{' '}
                {bill.shares
                  .map((s) => `${names.get(s.personId) ?? 'someone'}${s.weight === 1 ? '' : ` x${s.weight}`}`)
                  .join(', ')}
              </span>
              <span className="text-sm text-subtle">
                Used {bill.hitCount} {bill.hitCount === 1 ? 'time' : 'times'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
