'use client';
import { useCallback, useMemo } from 'react';
import { ErrorState } from '@/components/nett/error-state';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import type { PlaceOption } from '@/lib/data/types';
import type { PickerTab } from '@/lib/questions/card';
import { uiError } from '@/lib/ui-error';

interface PlacePickerProps {
  tab: PickerTab;
  /** null: the lists could not be loaded. */
  places: PlaceOption[] | null;
  onPick: (place: PlaceOption) => void;
}

const PLACEHOLDER: Record<PickerTab, string> = {
  category: 'Find a category',
  income: 'Find an income source',
  person: 'Find a person',
  transfer: 'Find an account',
  void: '',
};

const EMPTY: Record<PickerTab, string> = {
  category: 'No category by that name.',
  income: 'No income source by that name.',
  person: 'No one by that name.',
  transfer: 'No account by that name.',
  void: '',
};

const LISTS_FAILED = uiError('unexpected', {
  unexpected: { title: 'Lists did not load', message: 'Close this and try again in a moment.' },
});

/** Searchable list (cmdk): type to filter, arrows to move, Enter to file. */
export function PlacePicker({ tab, places, onPick }: PlacePickerProps) {
  const handleSelect = useCallback(
    (id: string) => {
      const place = places?.find((p) => p.id === id);
      if (place !== undefined) onPick(place);
    },
    [onPick, places],
  );
  const items = useMemo(
    () => places?.map((place) => ({ ...place, keywords: [place.name] })) ?? null,
    [places],
  );
  if (items === null) return <ErrorState error={LISTS_FAILED} compact />;
  return (
    <Command className="rounded-lg border bg-card p-1.5" loop>
      <CommandInput placeholder={PLACEHOLDER[tab]} />
      <CommandList className="max-h-[min(50dvh,22rem)]">
        <CommandEmpty>{EMPTY[tab]}</CommandEmpty>
        {items.map((item) => (
          <CommandItem key={item.id} value={item.id} keywords={item.keywords} onSelect={handleSelect}>
            {item.name}
          </CommandItem>
        ))}
      </CommandList>
    </Command>
  );
}
