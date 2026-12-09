import { Check } from 'lucide-react';
import type { InstitutionOption } from '@/lib/institutions/filter';
import { cn } from '@/lib/utils';
import { InstitutionTile } from './institution-tile';

/** The [option] name (contracts §C): the full name only (D-130). */
export function institutionName(option: InstitutionOption): string {
  return option.name;
}

/**
 * One row's content: the tile, the full name, and a check when chosen. Every bank, card and wallet
 * gets the same features, so no row says what Nett reads for it (D-130).
 */
export function InstitutionRow({ option, selected }: { option: InstitutionOption; selected: boolean }) {
  return (
    <>
      <InstitutionTile institution={option} />
      <span className="min-w-0 flex-1 font-medium break-words">{option.name}</span>
      <Check
        aria-hidden="true"
        className={cn('size-5 shrink-0 text-positive', selected ? 'visible' : 'invisible')}
      />
    </>
  );
}
