'use client';
import { useCallback, useState } from 'react';
import type { ChangeEvent } from 'react';
import { PlaceSelect } from '@/components/people/place-select';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import type { PlaceOption } from '@/lib/data/types';
import { useSetPlan } from '@/lib/plan/use-set-plan';
import { ShareWeights } from './share-weights';

interface SharedBillFormProps {
  categories: PlaceOption[];
  people: PlaceOption[];
}

/** A bill split by weights every time its description appears: your share to a category, theirs owed to you. */
export function SharedBillForm({ categories, people }: SharedBillFormProps) {
  const { save, pending } = useSetPlan();
  const [name, setName] = useState('');
  const [pattern, setPattern] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [weights, setWeights] = useState<Record<string, number>>(() =>
    Object.fromEntries([['me', 1], ...people.map((p) => [p.id, 1] as const)]),
  );
  const shares = people
    .filter((p) => (weights[p.id] ?? 0) > 0)
    .map((p) => ({ personId: p.id, weight: weights[p.id] ?? 0 }));
  const ready = name.trim() !== '' && pattern.trim() !== '' && categoryId !== null && shares.length > 0;

  const handleName = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setName(e.currentTarget.value);
  }, []);
  const handlePattern = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setPattern(e.currentTarget.value);
  }, []);
  const handleWeight = useCallback((id: string, weight: number) => {
    setWeights((w) => ({ ...w, [id]: weight }));
  }, []);
  const handleSave = useCallback(() => {
    if (!ready || categoryId === null) return;
    save(
      {
        section: 'shared_bill',
        template: {
          name: name.trim(),
          matchPattern: pattern.trim().toUpperCase(),
          myCategoryId: categoryId,
          myWeight: weights.me ?? 1,
          shares,
        },
      },
      `Saved ${name.trim()}`,
    );
  }, [categoryId, name, pattern, ready, save, shares, weights.me]);

  return (
    <form action={handleSave} className="flex flex-col gap-5">
      <Field>
        <FieldLabel htmlFor="bill-name">Name</FieldLabel>
        <Input
          id="bill-name"
          value={name}
          onChange={handleName}
          placeholder="Home internet"
          autoComplete="off"
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="bill-pattern">Matches description containing</FieldLabel>
        <Input
          id="bill-pattern"
          value={pattern}
          onChange={handlePattern}
          placeholder="SAMPLE TELCO"
          autoComplete="off"
          className="uppercase placeholder:normal-case"
        />
        <FieldDescription>As it appears in the SMS or on the statement.</FieldDescription>
      </Field>
      <PlaceSelect
        id="bill-category"
        label="My share category"
        places={categories}
        value={categoryId}
        onChange={setCategoryId}
      />
      <ShareWeights people={people} weights={weights} onWeight={handleWeight} />
      <Button type="submit" size="lg" disabled={pending || !ready} aria-busy={pending}>
        Save shared bill
      </Button>
    </form>
  );
}
