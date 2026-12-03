import Image from 'next/image';
import { logoSrc } from '@/lib/institutions/files';
import { monogram } from '@/lib/institutions/filter';
import type { InstitutionOption } from '@/lib/institutions/filter';
import { cn } from '@/lib/utils';

interface InstitutionTileProps {
  institution: Pick<InstitutionOption, 'name' | 'shortCode' | 'logo'>;
  className?: string;
}

/**
 * A bank or wallet's mark on one consistent rounded tile: its logo on a white plate with a hairline
 * (logos are drawn for white, also in dark mode), or a monogram when there is no clean mark.
 * Decorative: the name always sits beside it. Logos load through <img> only, never inline.
 */
export function InstitutionTile({ institution, className }: InstitutionTileProps) {
  const tile = 'inline-grid size-10 shrink-0 place-items-center overflow-hidden rounded-[10px] border';
  if (institution.logo === null) {
    return (
      <span
        aria-hidden="true"
        className={cn(tile, 'bg-muted text-xs font-semibold tracking-tight text-muted-foreground', className)}
      >
        {monogram(institution)}
      </span>
    );
  }
  return (
    <span aria-hidden="true" className={cn(tile, 'bg-logo-plate p-1', className)}>
      <Image
        src={logoSrc(institution.logo)}
        alt=""
        width={30}
        height={30}
        unoptimized
        className="size-full object-contain"
      />
    </span>
  );
}
