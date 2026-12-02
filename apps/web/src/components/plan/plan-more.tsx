import type { PlanView } from '@nett/server/contracts.ts';
import type { PickerData } from '@/lib/data/types';
import { ProjectsSection } from './projects-section';
import { SharedBillsSection } from './shared-bills-section';

export function PlanMore({ plan, lists }: { plan: PlanView; lists: PickerData }) {
  return (
    <>
      <ProjectsSection projects={plan.projects} />
      <SharedBillsSection bills={plan.sharedBills} categories={lists.categories} people={lists.people} />
    </>
  );
}
