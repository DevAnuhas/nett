import type { AccountSummary } from '@nett/server/contracts.ts';
import { PlacesList } from '@/components/institutions/places-list';
import type { ActionResult } from '@/lib/data/result';

interface SpendingAccountsProps {
  places: readonly AccountSummary[];
  onSpendingChange: (accountId: string, isSpendable: boolean) => Promise<ActionResult<unknown>>;
}

/**
 * Settings' list of accounts, cash included, each bank account, wallet and the cash wallet with its
 * spending-money switch (D-129); a card has none, as what it owes always comes off.
 */
export function SpendingAccounts({ places, onSpendingChange }: SpendingAccountsProps) {
  return (
    <>
      <p className="-mt-2 text-sm text-muted-foreground">
        Bank accounts, cards, wallets and your cash. Investments live on Plan.
      </p>
      <p className="-mt-2 text-sm text-muted-foreground">
        Safe to spend counts only the accounts switched on here. Leave savings off.
      </p>
      <PlacesList places={places} withCash onSpendingChange={onSpendingChange} />
    </>
  );
}
