import { Banknote } from 'lucide-react';
import type { ReactNode } from 'react';
import { institutionByCode } from '@nett/core/institutions.ts';
import type { AccountSummary } from '@nett/server/contracts.ts';
import { accountDetail } from '@/lib/format/account';
import { InstitutionTile } from './institution-tile';

const FOLLOWED: ReadonlySet<AccountSummary['kind']> = new Set(['bank', 'credit_card', 'wallet']);

interface PlacesListProps {
  places: readonly AccountSummary[];
  /** Onboarding lists the cash wallet too (it exists from the start); Settings lists what was added. */
  withCash: boolean;
  /** Settings: what goes under a place's name (its spending-money switch); nothing for null. */
  below?: (place: AccountSummary) => ReactNode;
}

/**
 * The bank accounts, cards and wallets Nett follows, each with its bank's or wallet's tile
 * (onboarding step 1 and Settings). Nothing when there are none. Server component: the registry
 * lookup stays on the server.
 */
export function PlacesList({ places, withCash, below }: PlacesListProps) {
  const shown = places.filter((a) => FOLLOWED.has(a.kind) || (withCash && a.kind === 'cash'));
  if (shown.length === 0) return null;
  return (
    <ul className="flex flex-col divide-y rounded-lg border bg-card">
      {shown.map((a) => {
        const institution = a.bankCode === null ? null : institutionByCode(a.bankCode);
        const extra = below?.(a) ?? null;
        const row = (
          <>
            {institution === null ? (
              <span
                aria-hidden="true"
                className="inline-grid size-10 shrink-0 place-items-center rounded-[10px] border bg-muted text-muted-foreground"
              >
                <Banknote className="size-5" />
              </span>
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
