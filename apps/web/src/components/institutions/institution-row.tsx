import { Check } from 'lucide-react';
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

/** The [option] name (contracts §C): starts with the full institution name. */
export function institutionName(option: InstitutionOption): string {
  return `${option.name}, ${option.shortCode}, ${SUPPORT_LABEL[option.support]}`;
}

/** One row's content: tile, full name over its short code, what nett reads, and a check when chosen. */
export function InstitutionRow({ option, selected }: { option: InstitutionOption; selected: boolean }) {
  const support = SUPPORT_LABEL[option.support];
  return (
    <>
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
    </>
  );
}
