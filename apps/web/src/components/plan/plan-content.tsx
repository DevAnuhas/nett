import { ErrorState } from '@/components/nett/error-state';
import { loadGoals, loadHoldings, loadPlan } from '@/lib/data/plan';
import { loadPickerData } from '@/lib/data/questions';
import type { PickerData } from '@/lib/data/types';
import { getViewer } from '@/lib/data/viewer';
import { CapsSection } from './caps-section';
import { GoalsSection } from './goals-section';
import { HoldingsSection } from './holdings-section';
import { PaydaySections } from './payday-sections';
import { PlanMore } from './plan-more';

const NO_PICKER: PickerData = { categories: [], incomeSources: [], people: [], accounts: [] };

export async function PlanContent() {
  const [plan, goals, holdings, picker, viewer] = await Promise.all([
    loadPlan(),
    loadGoals(),
    loadHoldings(),
    loadPickerData(),
    getViewer(),
  ]);
  if (!plan.ok) return <ErrorState error={plan.error} />;
  const lists = picker.ok ? picker.data : NO_PICKER;
  return (
    <div className="flex flex-col gap-[var(--nett-section-gap)]">
      <PaydaySections plan={plan.data} accounts={lists.accounts} />
      <CapsSection caps={plan.data.caps} categories={lists.categories} />
      {goals.ok ? (
        <GoalsSection goals={goals.data} today={viewer.today} />
      ) : (
        <ErrorState error={goals.error} compact />
      )}
      {holdings.ok ? (
        <HoldingsSection holdings={holdings.data} today={viewer.today} />
      ) : (
        <ErrorState error={holdings.error} compact />
      )}
      <PlanMore plan={plan.data} lists={lists} />
    </div>
  );
}
