'use client';
import { useCallback, useState } from 'react';
import type { Money } from '@nett/core/types.ts';
import { AmountField } from '@/components/nett/amount-field';
import { PlaceSelect } from '@/components/people/place-select';
import { Button } from '@/components/ui/button';
import type { PlaceOption } from '@/lib/data/types';
import { useSetPlan } from '@/lib/plan/use-set-plan';

interface CapFormProps {
  categories: PlaceOption[];
  /** Editing an existing cap. */
  existing?: { categoryId: string; cap: Money };
}

/** A per-cycle limit on one category. Only capped categories get a bar on Home. */
export function CapForm({ categories, existing }: CapFormProps) {
  const { save, pending } = useSetPlan();
  const [categoryId, setCategoryId] = useState<string | null>(existing?.categoryId ?? null);
  const [minor, setMinor] = useState<number | null>(existing?.cap.minor ?? null);
  const handleSave = useCallback(() => {
    if (categoryId !== null && minor !== null) {
      save({ section: 'cap', categoryId, capMinor: minor }, 'Cap saved');
    }
  }, [categoryId, minor, save]);
  const handleRemove = useCallback(() => {
    if (categoryId !== null) save({ section: 'cap', categoryId, capMinor: null }, 'Cap removed');
  }, [categoryId, save]);
  return (
    <form action={handleSave} className="flex flex-col gap-5">
      <PlaceSelect
        id="cap-category"
        label="Category"
        places={categories}
        value={categoryId}
        onChange={setCategoryId}
      />
      <AmountField
        label="Cap per cycle"
        defaultMinor={existing?.cap.minor ?? null}
        onValueChange={setMinor}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          size="lg"
          disabled={pending || categoryId === null || minor === null}
          aria-busy={pending}
        >
          Save cap
        </Button>
        {existing === undefined ? null : (
          <Button type="button" variant="ghost" size="lg" onClick={handleRemove} disabled={pending}>
            Remove cap
          </Button>
        )}
      </div>
    </form>
  );
}
