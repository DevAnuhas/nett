'use client';
import { useMemo } from 'react';
import { Select } from '@/components/nett/select';
import type { PickerData } from '@/lib/data/types';

interface FastAddPlacesProps {
  picker: PickerData | null;
  placeId: string | null;
  category: string;
  askValue: string;
  onPlace: (id: string) => void;
  onCategory: (id: string) => void;
}

/** Where the money came from (Cash unless you say otherwise) and what it was (or ask me later). */
export function FastAddPlaces({
  picker,
  placeId,
  category,
  askValue,
  onPlace,
  onCategory,
}: FastAddPlacesProps) {
  const accounts = useMemo(
    () => (picker?.accounts ?? []).map((a) => ({ value: a.id, label: a.name })),
    [picker],
  );
  const categories = useMemo(
    () => [
      { value: askValue, label: 'Ask me later' },
      ...(picker?.categories ?? []).map((c) => ({ value: c.id, label: c.name })),
    ],
    [askValue, picker],
  );
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Select
        label="Paid from"
        options={accounts}
        value={placeId}
        onValueChange={onPlace}
        placeholder="Cash"
        disabled={picker === null}
      />
      <Select
        label="Category"
        options={categories}
        value={category}
        onValueChange={onCategory}
        disabled={picker === null}
      />
    </div>
  );
}
