import { Banknote } from 'lucide-react';
import { institutionByCode } from '@nett/core/institutions.ts';
import type { AccountSummary } from '@nett/server/contracts.ts';
import { SpendingMoneySwitch } from '@/components/settings/spending-money-switch';
import type { ActionResult } from '@/lib/data/result';
import { accountDetail } from '@/lib/format/account';
import { hasSpendingSwitch } from '@/lib/settings/spending-money';
import { InstitutionTile } from './institution-tile';
import { MarkTile } from './mark-tile';
import type { TileContent } from './mark-tile';

const FOLLOWED: ReadonlySet<AccountSummary['kind']> = new Set(['bank', 'credit_card', 'wallet']);

/** A place with no bank, card or wallet (cash): the note glyph, on the same tile as the logos. */
const CASH_MARK: TileContent = { kind: 'glyph', icon: Banknote };

interface PlacesListProps {
  places: readonly AccountSummary[];
  /** List the cash wallet too (it exists from the start): onboarding does, and Settings for its switch. */
  withCash: boolean;
  /** Settings: each bank account, wallet and the cash wallet gets its spending-money switch (D-129). */
  onSpendingChange?: (accountId: string, isSpendable: boolean) => Promise<ActionResult<unknown>>;
}

/**
 * The bank accounts, cards and wallets Nett follows, and the cash wallet when asked, each with its
 * bank's or wallet's tile, all on the one tile (D-130) (onboarding step 1 and Settings, where each
 * also carries its spending-money switch, D-129). Nothing when there are none. Server component:
 * the registry lookup stays on the server.
 */
export function PlacesList({ places, withCash, onSpendingChange }: PlacesListProps) {
  const shown = places.filter((a) => FOLLOWED.has(a.kind) || (withCash && a.kind === 'cash'));
  if (shown.length === 0) return null;
  return (
    <ul className="flex flex-col divide-y rounded-lg border bg-card">
      {shown.map((a) => {
        const institution = a.bankCode === null ? null : institutionByCode(a.bankCode);
        const extra =
          onSpendingChange === undefined || !hasSpendingSwitch(a.kind) ? null : (
            <SpendingMoneySwitch
              accountId={a.id}
              accountName={a.name}
              checked={a.isSpendable}
              onChange={onSpendingChange}
            />
          );
        const row = (
          <>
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
          </>
        );
        if (extra === null) {
          return (
            <li key={a.id} className="flex items-center gap-3 px-4 py-3">
              {row}
            </li>
          );
        }
        return (
          <li key={a.id} className="flex flex-col gap-2 px-4 py-3">
            <div className="flex items-center gap-3">{row}</div>
            {extra}
          </li>
        );
      })}
    </ul>
  );
}
