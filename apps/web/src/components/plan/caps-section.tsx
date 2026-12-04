import { formatMoney } from '@nett/core/money.ts';
import type { PlanView } from '@nett/server/contracts.ts';
import { SpendingBar } from '@/components/home/spending-bar';
import { Amount } from '@/components/nett/amount';
import { SectionHeader } from '@/components/nett/section-header';
import type { PlaceOption } from '@/lib/data/types';
import { CapForm } from './forms/cap-form';
import { PlanSheet } from './plan-sheet';

function fill(spent: number, cap: number): number {
  return cap <= 0 ? 0 : Math.min(100, Number((BigInt(Math.max(0, spent)) * 100n) / BigInt(cap)));
}

/** Limits only on the categories you choose. */
export function CapsSection({ caps, categories }: { caps: PlanView['caps']; categories: PlaceOption[] }) {
  return (
    <section id="caps" aria-labelledby="caps-title" className="scroll-mt-6">
      <SectionHeader id="caps-title" title="Category caps">
        <PlanSheet trigger="Add cap" title="Add a cap" description="A limit per pay cycle for one category.">
          <CapForm categories={categories} />
        </PlanSheet>
      </SectionHeader>
      {caps.length === 0 ? (
        <p className="text-muted-foreground">No caps. Add one for a category you want to keep an eye on.</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {caps.map((cap) => {
            const over = cap.spent.minor > cap.cap.minor;
            return (
              <li key={cap.categoryId} className="flex flex-col gap-1.5 p-4">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="font-medium">{cap.name}</span>
                  <Amount value={cap.spent} />
                </span>
                <SpendingBar fill={fill(cap.spent.minor, cap.cap.minor)} over={over} />
                <span className="flex items-center justify-between gap-3">
                  <span className={over ? 'text-sm font-medium text-attention' : 'text-sm text-subtle'}>
                    {over ? 'Over the ' : 'Of a '}
                    {formatMoney(cap.cap)} cap
                  </span>
                  <PlanSheet
                    trigger="Edit"
                    label={`Edit the ${cap.name} cap`}
                    title={`Cap for ${cap.name}`}
                    variant="ghost"
                  >
                    <CapForm categories={categories} existing={cap} />
                  </PlanSheet>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
