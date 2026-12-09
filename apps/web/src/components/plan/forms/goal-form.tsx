'use client';
import { useCallback, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { GoalView } from '@nett/server/contracts.ts';
import { Button } from '@/components/ui/button';
import { addOrSaveLabel, addedOrSaved, depositBps, goalFields, goalInput } from '@/lib/plan/edit';
import type { GoalFields } from '@/lib/plan/edit';
import { useSetPlan } from '@/lib/plan/use-set-plan';
import { GoalTargetDate } from './goal-target-date';
import { GoalTargetFields } from './goal-target-fields';
import { PercentField } from './percent-field';
import { PlanNameField } from './plan-name-field';

interface GoalFormProps {
  today: string;
  /** Editing this goal; adding a new one when left out. */
  goal?: GoalView | null;
}

/**
 * A goal: a fixed target, or a moving one (price per unit x quantity), optionally only a deposit
 * share and a day to reach it by. Added or edited (the iPhone app's goal sheet).
 */
export function GoalForm({ today, goal = null }: GoalFormProps) {
  const { save, pending } = useSetPlan();
  const [fields, setFields] = useState(() => goalFields(goal, today));
  const editing = goal !== null;
  const input = goalInput(fields, goal);
  const patch = useCallback((change: Partial<GoalFields>) => {
    setFields((f) => ({ ...f, ...change }));
  }, []);
  const handleName = useCallback(
    (name: string) => {
      patch({ name });
    },
    [patch],
  );
  const handleDeposit = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      patch({ deposit: event.currentTarget.value });
    },
    [patch],
  );
  const handleHasDate = useCallback(
    (hasTargetDate: boolean) => {
      patch({ hasTargetDate });
    },
    [patch],
  );
  const handleDate = useCallback(
    (targetDate: string) => {
      patch({ targetDate });
    },
    [patch],
  );
  const handleSave = useCallback(() => {
    if (input !== null) save(input, addedOrSaved(fields.name, editing));
  }, [editing, fields.name, input, save]);

  return (
    <form action={handleSave} className="flex flex-col gap-5">
      <PlanNameField
        id="goal-name"
        label="Goal name"
        value={fields.name}
        placeholder="Land in Kandy"
        onChange={handleName}
      />
      <GoalTargetFields fields={fields} currency={goal?.fullPrice.currency} onPatch={patch} />
      <PercentField
        id="goal-deposit"
        label="Deposit share (optional)"
        value={fields.deposit}
        valid={depositBps(fields.deposit) !== undefined}
        onChange={handleDeposit}
        hint="Saving for a deposit only? Enter it, like 25. The target becomes that share of the price."
      />
      <GoalTargetDate
        on={fields.hasTargetDate}
        date={fields.targetDate}
        today={today}
        onToggle={handleHasDate}
        onDate={handleDate}
      />
      <Button type="submit" size="lg" wrap disabled={pending || input === null} aria-busy={pending}>
        {addOrSaveLabel('goal', fields.name, editing)}
      </Button>
    </form>
  );
}
