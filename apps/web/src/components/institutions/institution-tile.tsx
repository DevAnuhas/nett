import { tileMark } from '@nett/core/institution-tile.ts';
import type { Institution } from '@nett/core/institutions.ts';
import { MarkTile } from './mark-tile';

/** A bank's, card network's or wallet's tile (D-130): its logo, or its monogram when it has none. */
export function InstitutionTile({
  institution,
}: {
  institution: Pick<Institution, 'name' | 'shortCode' | 'logo'>;
}) {
  return <MarkTile mark={tileMark(institution)} />;
}
