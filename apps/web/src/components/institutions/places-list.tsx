import { Banknote } from 'lucide-react';
import { institutionByCode } from '@nett/core/institutions.ts';
import type { AccountSummary } from '@nett/server/contracts.ts';
import { accountDetail } from '@/lib/format/account';
import { InstitutionTile } from './institution-tile';
import { MarkTile } from './mark-tile';
import type { TileContent } from './mark-tile';

const FOLLOWED: ReadonlySet<AccountSummary['kind']> = new Set(['bank', 'credit_card', 'wallet']);

/** A place with no bank, card or wallet (cash): the note glyph, on the same tile as the logos. */
const CASH_MARK: TileContent = { kind: 'glyph', icon: Banknote };

interface PlacesListProps {
  places: readonly AccountSummary[];
  /** Onboarding lists the cash wallet too (it exists from the start); Settings lists what was added. */
  withCash: boolean;
}

/**
 * The bank accounts, cards and wallets Nett follows, each with its bank's, card network's or
 * wallet's tile, all on the one tile (D-130) (onboarding step 1 and Settings). Nothing when there are none. Server component: the registry
 * lookup stays on the server.
 */
export function PlacesList({ places, withCash }: PlacesListProps) {
  const shown = places.filter((a) => FOLLOWED.has(a.kind) || (withCash && a.kind === 'cash'));
  if (shown.length === 0) return null;
  return (
    <ul className="flex flex-col divide-y rounded-lg border bg-card">
      {shown.map((a) => {
        const institution = a.bankCode === null ? null : institutionByCode(a.bankCode);
        return (
          <li key={a.id} className="flex items-center gap-3 px-4 py-3">
            {institution === null ? (
              <MarkTile mark={CASH_MARK} />
            ) : (
              <InstitutionTile institution={institution} />
            )}
            <span className="flex min-w-0 flex-col">
              <span className="font-medium break-words">{a.name}</span>
              <span className="text-sm text-subtle">
                {institution === null ? accountDetail(a) : `${institution.name}, ${accountDetail(a)}`}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
