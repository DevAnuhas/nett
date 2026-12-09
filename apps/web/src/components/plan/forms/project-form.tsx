'use client';
import { useCallback, useState } from 'react';
import type { PlanView } from '@nett/server/contracts.ts';
import { AmountField } from '@/components/nett/amount-field';
import { Button } from '@/components/ui/button';
import { PROJECT_STATUSES, addOrSaveLabel, addedOrSaved, projectFields, projectInput } from '@/lib/plan/edit';
import type { ProjectStatus } from '@/lib/plan/edit';
import { useSetPlan } from '@/lib/plan/use-set-plan';
import { ChoiceToggle } from './choice-toggle';
import { PlanNameField } from './plan-name-field';

type Project = PlanView['projects'][number];

/**
 * A project keeps its spending out of personal spending and Safe to spend. Editing one can also
 * mark it Done or Archived (the iPhone app's Status).
 */
export function ProjectForm({ project = null }: { project?: Project | null }) {
  const { save, pending } = useSetPlan();
  const [fields, setFields] = useState(() => projectFields(project));
  const input = projectInput(fields, project);
  const editing = project !== null;
  const handleName = useCallback((name: string) => {
    setFields((f) => ({ ...f, name }));
  }, []);
  const handleBudget = useCallback((budgetMinor: number | null) => {
    setFields((f) => ({ ...f, budgetMinor }));
  }, []);
  const handleStatus = useCallback((status: ProjectStatus) => {
    setFields((f) => ({ ...f, status }));
  }, []);
  const handleSave = useCallback(() => {
    if (input !== null) save(input, addedOrSaved(fields.name, editing));
  }, [editing, fields.name, input, save]);
  return (
    <form action={handleSave} className="flex flex-col gap-5">
      <PlanNameField
        id="project-name"
        label="Project name"
        value={fields.name}
        placeholder="Roof repair"
        onChange={handleName}
      />
      <AmountField
        label="Budget (optional)"
        placeholder="No budget"
        defaultMinor={fields.budgetMinor}
        onValueChange={handleBudget}
      />
      {editing ? (
        <ChoiceToggle
          label="Status"
          options={PROJECT_STATUSES}
          value={fields.status}
          onChange={handleStatus}
        />
      ) : null}
      <Button type="submit" size="lg" wrap disabled={pending || input === null} aria-busy={pending}>
        {addOrSaveLabel('project', fields.name, editing)}
      </Button>
    </form>
  );
}
