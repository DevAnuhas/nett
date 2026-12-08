'use client';
import { useCallback } from 'react';
import { Segmented, SegmentedItem } from '@/components/nett/segmented';
import type { EntryDirection } from '@/lib/entries/entry-form';

interface FastAddKindProps {
  direction: EntryDirection;
  onDirection: (direction: EntryDirection) => void;
}

/** Spend or Money in: the iPhone app's two money choices, as the web's segmented control. */
export function FastAddKind({ direction, onDirection }: FastAddKindProps) {
  const handleChange = useCallback(
    (value: string) => {
      if (value === 'out' || value === 'in') onDirection(value);
    },
    [onDirection],
  );
  return (
    <Segmented label="Spend or money in" value={direction} onValueChange={handleChange}>
      <SegmentedItem value="out">Spend</SegmentedItem>
      <SegmentedItem value="in">Money in</SegmentedItem>
    </Segmented>
  );
}
