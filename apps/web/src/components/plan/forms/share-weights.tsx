'use client';
import { useCallback } from 'react';
import type { ChangeEvent } from 'react';
import { Input } from '@/components/ui/input';
import type { PlaceOption } from '@/lib/data/types';
import { MAX_WEIGHT, ME } from '@/lib/plan/edit';

interface ShareWeightsProps {
  people: PlaceOption[];
  weights: Record<string, number>;
  onWeight: (id: string, weight: number) => void;
  /** Why the shares cannot be saved ("Shares are whole numbers from 0 to 99."), or null. */
  problem?: string | null;
}

/** Whole-number weights: 1 each splits evenly; 2 for someone takes twice the share; 0 leaves them out. */
export function ShareWeights({ people, weights, onWeight, problem = null }: ShareWeightsProps) {
  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const { id } = event.currentTarget.dataset;
      const weight = Math.trunc(Number(event.currentTarget.value));
      if (id !== undefined) onWeight(id, Number.isSafeInteger(weight) && weight >= 0 ? weight : 0);
    },
    [onWeight],
  );
  const rows = [
    { id: ME, label: 'Your share' },
    ...people.map((p) => ({ id: p.id, label: `${p.name} share` })),
  ];
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-medium">Split</legend>
      {rows.map((row) => (
        <div key={row.id} className="flex items-center justify-between gap-3">
          <label htmlFor={`weight-${row.id}`} className="text-base">
            {row.label}
          </label>
          <Input
            id={`weight-${row.id}`}
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_WEIGHT}
            step={1}
            data-id={row.id}
            value={weights[row.id] ?? 0}
            onChange={handleChange}
            className="w-20 text-right nett-amount"
          />
        </div>
      ))}
      <p className="text-sm text-subtle">1 each splits evenly. 0 leaves someone out.</p>
      {problem === null ? null : (
        <p role="alert" className="text-sm font-medium text-attention">
          {problem}
        </p>
      )}
    </fieldset>
  );
}
