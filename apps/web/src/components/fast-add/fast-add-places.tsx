'use client';
import { Field, FieldLabel } from '@/components/ui/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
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
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field>
        <FieldLabel htmlFor="fast-add-place">Paid from</FieldLabel>
        <Select value={placeId ?? undefined} onValueChange={onPlace} disabled={picker === null}>
          <SelectTrigger id="fast-add-place" className="w-full">
            <SelectValue placeholder="Cash" />
          </SelectTrigger>
          <SelectContent>
            {picker?.accounts.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field>
        <FieldLabel htmlFor="fast-add-category">Category</FieldLabel>
        <Select value={category} onValueChange={onCategory} disabled={picker === null}>
          <SelectTrigger id="fast-add-category" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={askValue}>Ask me later</SelectItem>
            {picker?.categories.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    </div>
  );
}
