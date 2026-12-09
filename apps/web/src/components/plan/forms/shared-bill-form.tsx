'use client';
import { useCallback, useState } from 'react';
import type { PlanView } from '@nett/server/contracts.ts';
import { PlaceSelect } from '@/components/people/place-select';
import { Button } from '@/components/ui/button';
import type { PlaceOption } from '@/lib/data/types';
import { addOrSaveLabel, sharedBillFields, sharedBillInput, sharesProblem } from '@/lib/plan/edit';
import { useSetPlan } from '@/lib/plan/use-set-plan';
import { PatternField } from './pattern-field';
import { PlanNameField } from './plan-name-field';
import { ShareWeights } from './share-weights';

interface SharedBillFormProps {
  categories: PlaceOption[];
  people: PlaceOption[];
  /** Editing this bill; adding a new one when left out. */
  bill?: PlanView['sharedBills'][number] | null;
}

/**
 * A bill split by weights every time its description appears: your share to a category, theirs
 * owed to you. Added or edited (the iPhone app's shared bill sheet).
 */
export function SharedBillForm({ categories, people, bill = null }: SharedBillFormProps) {
  const { save, pending } = useSetPlan();
  const [fields, setFields] = useState(() => sharedBillFields(bill, people));
  const input = sharedBillInput(fields, people, bill);

  const handleName = useCallback((name: string) => {
    setFields((f) => ({ ...f, name }));
  }, []);
  const handlePattern = useCallback((pattern: string) => {
    setFields((f) => ({ ...f, pattern }));
  }, []);
  const handleCategory = useCallback((categoryId: string) => {
    setFields((f) => ({ ...f, categoryId }));
  }, []);
  const handleWeight = useCallback((id: string, weight: number) => {
    setFields((f) => ({ ...f, weights: { ...f.weights, [id]: weight } }));
  }, []);
  const handleSave = useCallback(() => {
    if (input !== null) save(input, `Saved ${fields.name.trim()}`);
  }, [fields.name, input, save]);

  return (
    <form action={handleSave} className="flex flex-col gap-5">
      <PlanNameField
        id="bill-name"
        label="Name"
        value={fields.name}
        placeholder="Home internet"
        onChange={handleName}
      />
      <PatternField
        id="bill-pattern"
        label="Matches description containing"
        value={fields.pattern}
        placeholder="SAMPLE TELCO"
        hint="As it appears in the SMS or on the statement."
        onChange={handlePattern}
      />
      <PlaceSelect
        label="My share category"
        places={categories}
        value={fields.categoryId}
        onChange={handleCategory}
      />
      <ShareWeights
        people={people}
        weights={fields.weights}
        onWeight={handleWeight}
        problem={sharesProblem(fields, people)}
      />
      <Button type="submit" size="lg" wrap disabled={pending || input === null} aria-busy={pending}>
        {addOrSaveLabel('shared bill', fields.name, bill !== null)}
      </Button>
    </form>
  );
}
