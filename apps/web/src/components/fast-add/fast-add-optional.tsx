'use client';
import { useCallback, useMemo } from 'react';
import { Select } from '@/components/nett/select';
import { SwitchField } from '@/components/nett/switch-field';
import { FieldLegend, FieldSet } from '@/components/ui/field';
import type { AddFormData } from '@/lib/data/types';
import type { EntryChoices, EntryView } from '@/lib/entries/entry-form';

/** The Select value for "No one" / "None" (null in the choices). */
const NONE = 'none';

interface FastAddOptionalProps {
  data: AddFormData | null;
  choices: EntryChoices;
  view: EntryView;
  onChange: (patch: Partial<EntryChoices>) => void;
}

function fromNone(value: string): string | null {
  return value === NONE ? null : value;
}

/**
 * The iPhone app's "Optional" section: a person (who owes you all of it, or with whom you each pay
 * half; for money in, who paid you back) and a project, offered only when one is active.
 */
export function FastAddOptional({ data, choices, view, onChange }: FastAddOptionalProps) {
  const people = useMemo(
    () => [
      { value: NONE, label: 'No one' },
      ...(data?.picker.people ?? []).map((p) => ({ value: p.id, label: p.name })),
    ],
    [data],
  );
  const projects = useMemo(
    () => [
      { value: NONE, label: 'None' },
      ...(data?.projects ?? []).map((p) => ({ value: p.id, label: p.name })),
    ],
    [data],
  );
  const person = data?.picker.people.find((p) => p.id === choices.personId) ?? null;
  const handlePerson = useCallback(
    (id: string) => {
      onChange({ personId: fromNone(id) });
    },
    [onChange],
  );
  const handleProject = useCallback(
    (id: string) => {
      onChange({ projectId: fromNone(id) });
    },
    [onChange],
  );
  const handleSplit = useCallback(
    (on: boolean) => {
      onChange({ splitHalf: on });
    },
    [onChange],
  );
  return (
    <FieldSet>
      <FieldLegend>Optional</FieldLegend>
      <Select
        label="Person"
        options={people}
        value={choices.personId ?? NONE}
        onValueChange={handlePerson}
        hint={view.personLine ?? undefined}
        disabled={data === null}
      />
      {choices.direction === 'out' && person !== null ? (
        <SwitchField
          label={`Split it equally with ${person.name}`}
          checked={choices.splitHalf}
          onCheckedChange={handleSplit}
        />
      ) : null}
      {projects.length > 1 ? (
        <Select
          label="Project"
          options={projects}
          value={choices.projectId ?? NONE}
          onValueChange={handleProject}
        />
      ) : null}
    </FieldSet>
  );
}
