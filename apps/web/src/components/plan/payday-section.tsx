import { formatMoney } from '@nett/core/money.ts';
import type { PlanView } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { SectionHeader } from '@/components/nett/section-header';
import type { PlaceOption } from '@/lib/data/types';
import { savingsSentence } from '@/lib/plan/format';
import { ReservedForm } from './forms/reserved-form';
import { SavingsForm } from './forms/savings-form';
import { PlanSheet } from './plan-sheet';

interface PaydaySectionProps {
  plan: PlanView;
  accounts: PlaceOption[];
}

function ordinal(day: number): string {
  if (day % 100 >= 11 && day % 100 <= 13) return `${day}th`;
  return `${day}${['th', 'st', 'nd', 'rd'][day % 10] ?? 'th'}`;
}

/** Income, savings first, and what is set aside before Safe to spend. */
export function PaydaySection({ plan, accounts }: PaydaySectionProps) {
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  return (
    <section id="payday" aria-labelledby="payday-title" className="scroll-mt-6">
      <SectionHeader id="payday-title" title="Payday and savings" />
      <div className="flex flex-col divide-y rounded-lg border bg-card">
        {plan.incomeProfiles.map((income) => (
          <div key={income.accountId} className="flex flex-col gap-0.5 p-4">
            <span className="font-medium">{income.name}</span>
            <span className="text-sm text-muted-foreground">
              {income.expected === null ? 'Amount varies' : formatMoney(income.expected)}
              {income.expectedDay === null ? '' : `, around the ${ordinal(income.expectedDay)}`}
              {income.payerPattern === null ? '' : `, from ${income.payerPattern}`}
            </span>
          </div>
        ))}
        <div className="flex items-start justify-between gap-3 p-4">
          <div className="flex flex-col gap-0.5">
            <span className="font-medium">Savings</span>
            <span className="text-sm text-muted-foreground">{savingsSentence(plan.savings, names)}</span>
          </div>
          <PlanSheet
            trigger="Change"
            title="Savings on payday"
            description="Nett proposes this transfer each payday; you confirm it."
          >
            <SavingsForm savings={plan.savings} accounts={accounts} />
          </PlanSheet>
        </div>
        <div className="flex items-start justify-between gap-3 p-4">
          <div className="flex flex-col gap-0.5">
            {/* Two flex items, so a narrow screen wraps the amount flush left (no stray indent). */}
            <span className="flex flex-wrap items-baseline gap-x-2 font-medium">
              <span>Reserved each cycle</span>
              <Amount value={plan.reserved} />
            </span>
            <span className="text-sm text-muted-foreground">
              Bills paid from the pool before Safe to spend.
            </span>
          </div>
          <PlanSheet trigger="Change" title="Reserved each cycle">
            <ReservedForm reserved={plan.reserved} />
          </PlanSheet>
        </div>
      </div>
    </section>
  );
}
