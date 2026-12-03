'use client';
import { Check } from 'lucide-react';
import { useCallback } from 'react';
import type { InstitutionSupport } from '@nett/core/institutions.ts';
import { Badge } from '@/components/ui/badge';
import { SUPPORT_LABEL } from '@/lib/institutions/filter';
import type { InstitutionOption } from '@/lib/institutions/filter';
import { cn } from '@/lib/utils';
import { InstitutionTile } from './institution-tile';

/**
 * Mint for the banks nett reads by SMS and statement, a firm outline for statements, a hairline
 * for manual. Outlines, not grey fills: the active row is grey.
 */
const BADGE: Record<InstitutionSupport, 'verified' | 'unverified' | 'outline'> = {
  sms_and_statements: 'verified',
  statements: 'unverified',
  manual: 'outline',
};

interface InstitutionRowProps {
  id: string;
  option: InstitutionOption;
  selected: boolean;
  active: boolean;
  index: number;
  onChoose: (code: string) => void;
  onHover: (index: number) => void;
}

/**
 * One [option]: tile, full name over its short code, what nett reads, and a check when chosen.
 * Its name starts with the full institution name (contracts §C). Keys live on the search field
 * (aria-activedescendant), so the row itself only takes a tap or a click.
 */
export function InstitutionRow({
  id,
  option,
  selected,
  active,
  index,
  onChoose,
  onHover,
}: InstitutionRowProps) {
  const support = SUPPORT_LABEL[option.support];
  const handleClick = useCallback(() => {
    onChoose(option.code);
  }, [onChoose, option.code]);
  const handleMove = useCallback(() => {
    onHover(index);
  }, [index, onHover]);
  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events -- keys live on the search field
    <div
      // A native <option> cannot hold a tile or a badge: ARIA listbox option.
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- see above
      role="option"
      tabIndex={-1}
      id={id}
      aria-selected={selected}
      aria-label={`${option.name}, ${option.shortCode}, ${support}`}
      data-active={active}
      onClick={handleClick}
      onPointerMove={handleMove}
      className={cn(
        'flex min-h-14 cursor-pointer items-center gap-3 rounded-md px-2 py-2 outline-none',
        active && 'bg-muted',
      )}
    >
      <InstitutionTile institution={option} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium break-words">{option.name}</span>
        <span className="text-sm text-subtle">{option.shortCode}</span>
      </span>
      <Badge
        variant={BADGE[option.support]}
        className="text-muted-foreground data-[variant=verified]:text-foreground"
      >
        {support}
      </Badge>
      <Check
        aria-hidden="true"
        className={cn('size-5 shrink-0 text-positive', selected ? 'visible' : 'invisible')}
      />
    </div>
  );
}
