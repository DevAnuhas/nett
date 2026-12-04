'use client';
import { useCallback, useMemo } from 'react';
import { Select } from '@/components/nett/select';
import type { PickerData } from '@/lib/data/types';
import type { EntryChoices, EntryView } from '@/lib/entries/entry-form';

/** The Select value for "Ask me later" (null in the choices). */
const ASK = 'ask';

interface FastAddPlacesProps {
  picker: PickerData | null;
  choices: EntryChoices;
  view: EntryView;
  onChange: (patch: Partial<EntryChoices>) => void;
}

function fromAsk(value: string): string | null {
  return value === ASK ? null : value;
}

/**
 * Where the money came from (Cash unless you say otherwise) or went into (always picked), and what
 * it was: a category, or for money in where it came from, with "Ask me later" first.
 */
export function FastAddPlaces({ picker, choices, view, onChange }: FastAddPlacesProps) {
  const places = useMemo(() => view.places.map((p) => ({ value: p.id, label: p.name })), [view.places]);
  const categories = useMemo(
    () => [
      { value: ASK, label: 'Ask me later' },
      ...(picker?.categories ?? []).map((c) => ({ value: c.id, label: c.name })),
    ],
    [picker],
  );
  const sources = useMemo(
    () => [
      { value: ASK, label: 'Ask me later' },
      ...(picker?.incomeSources ?? []).map((c) => ({ value: c.id, label: c.name })),
    ],
    [picker],
  );
  const handlePlace = useCallback(
    (id: string) => {
      onChange({ placeId: id });
    },
    [onChange],
  );
  const handleCategory = useCallback(
    (id: string) => {
      onChange({ categoryId: fromAsk(id) });
    },
    [onChange],
  );
  const handleSource = useCallback(
    (id: string) => {
      onChange({ incomeId: fromAsk(id) });
    },
    [onChange],
  );
  const out = choices.direction === 'out';
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Select
        label={out ? 'Paid from' : 'Paid into'}
        options={places}
        value={view.place?.id ?? null}
        onValueChange={handlePlace}
        placeholder="Choose"
        disabled={picker === null}
      />
      {view.asksCategory ? (
        <Select
          label={view.categoryLabel}
          options={categories}
          value={choices.categoryId ?? ASK}
          onValueChange={handleCategory}
          disabled={picker === null}
        />
      ) : null}
      {view.asksIncome ? (
        <Select
          label="From"
          options={sources}
          value={choices.incomeId ?? ASK}
          onValueChange={handleSource}
          disabled={picker === null}
        />
      ) : null}
    </div>
  );
}
