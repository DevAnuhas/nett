'use client';
import { useCallback, useState } from 'react';
import type { ChangeEvent } from 'react';
import { AmountField } from '@/components/nett/amount-field';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useSetPlan } from '@/lib/plan/use-set-plan';

/** A project keeps its spending out of personal spending and Safe to spend. */
export function ProjectForm() {
  const { save, pending } = useSetPlan();
  const [name, setName] = useState('');
  const [budget, setBudget] = useState<number | null>(null);
  const handleName = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setName(event.currentTarget.value);
  }, []);
  const handleSave = useCallback(() => {
    const trimmed = name.trim();
    if (trimmed !== '') {
      save({ section: 'project', project: { name: trimmed, budgetMinor: budget } }, `Added ${trimmed}`);
    }
  }, [budget, name, save]);
  return (
    <form action={handleSave} className="flex flex-col gap-5">
      <Field>
        <FieldLabel htmlFor="project-name">Project name</FieldLabel>
        <Input
          id="project-name"
          value={name}
          onChange={handleName}
          placeholder="Roof repair"
          autoComplete="off"
        />
      </Field>
      <AmountField label="Budget (optional)" onValueChange={setBudget} />
      <Button type="submit" size="lg" disabled={pending || name.trim() === ''} aria-busy={pending}>
        Save project
      </Button>
    </form>
  );
}
