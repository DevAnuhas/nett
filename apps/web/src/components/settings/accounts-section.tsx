import type { AccountSummary } from '@nett/server/contracts.ts';
import { PlacesList } from '@/components/institutions/places-list';
import { SectionHeader } from '@/components/nett/section-header';
import { AddAccount } from '@/components/onboarding/add-account';
import { setSpendingMoneyAction } from '@/lib/actions/accounts';
import { institutionOptions } from '@/lib/institutions/options';
import { hasSpendingSwitch } from '@/lib/settings/spending-money';
import { SpendingMoneySwitch } from './spending-money-switch';

function spendingSwitch(place: AccountSummary) {
  if (!hasSpendingSwitch(place.kind)) return null;
  return (
    <SpendingMoneySwitch
      accountId={place.id}
      accountName={place.name}
      checked={place.isSpendable}
      onChange={setSpendingMoneyAction}
    />
  );
}

/**
 * The bank accounts, cards, wallets and cash Nett follows, each with its spending-money switch (cards
 * have none), and adding one (the same form as onboarding).
 */
export function AccountsSection({ places }: { places: readonly AccountSummary[] }) {
  return (
    <section id="accounts" aria-labelledby="accounts-title" className="flex scroll-mt-6 flex-col gap-3">
      <SectionHeader id="accounts-title" title="Accounts" />
      <p className="-mt-2 text-sm text-muted-foreground">
        Bank accounts, cards, wallets and your cash. Investments live on Plan.
      </p>
      <p className="-mt-2 text-sm text-muted-foreground">
        Safe to spend counts only the accounts switched on here. Leave savings off.
      </p>
      <PlacesList places={places} withCash below={spendingSwitch} />
      <AddAccount banks={institutionOptions('bank')} wallets={institutionOptions('wallet')} />
    </section>
  );
}
