import type { PlanView, SafeToSpend } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { SectionHeader } from '@/components/nett/section-header';
import type { PlaceOption } from '@/lib/data/types';
import { incomeLine, savingsSentence } from '@/lib/plan/format';
import { IncomeForm } from './forms/income-form';
import { ReservedForm } from './forms/reserved-form';
import { SavingsForm } from './forms/savings-form';
import { PlanSheet } from './plan-sheet';
import { SafeToSpendRow } from './safe-to-spend-row';

interface PaydaySectionProps {
  plan: PlanView;
  accounts: PlaceOption[];
  /** Null when it could not be read: the row is left out, the settings still show. */
  safe: SafeToSpend | null;
  today: string;
}

/** Safe to spend and what makes it: income, savings first, and what is set aside. */
export function PaydaySection({ plan, accounts, safe, today }: PaydaySectionProps) {
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  return (
    <section id="payday" aria-labelledby="payday-title" className="scroll-mt-6">
      <SectionHeader id="payday-title" title="Payday and savings" focusable>
        <PlanSheet trigger="Add income" title="Add income">
          <IncomeForm />
        </PlanSheet>
      </SectionHeader>
      <div className="flex flex-col divide-y rounded-lg border bg-card">
        {safe === null ? null : <SafeToSpendRow safe={safe} today={today} />}
        {plan.incomeProfiles.map((income) => (
          <div key={income.accountId} className="flex items-start justify-between gap-3 p-4">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium">{income.name}</span>
              <span className="text-sm text-muted-foreground">{incomeLine(income)}</span>
            </div>
            <PlanSheet trigger="Edit" label={`Edit ${income.name}`} title="Income">
              <IncomeForm income={income} />
            </PlanSheet>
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
