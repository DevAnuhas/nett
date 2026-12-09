import type { AccountSummary } from '@nett/server/contracts.ts';
import { PlacesList } from '@/components/institutions/places-list';
import { SectionHeader } from '@/components/nett/section-header';
import { AddAccount } from '@/components/onboarding/add-account';
import { setSpendingMoneyAction } from '@/lib/actions/accounts';
import { institutionOptions } from '@/lib/institutions/options';
import { SpendingMoneySwitch } from './spending-money-switch';

/** Bank accounts and wallets can be spending money; what a card owes always comes off (D-129). */
const SWITCHABLE: ReadonlySet<AccountSummary['kind']> = new Set(['bank', 'wallet']);

function spendingSwitch(place: AccountSummary) {
  if (!SWITCHABLE.has(place.kind)) return null;
  return (
    <SpendingMoneySwitch
      accountId={place.id}
      accountName={place.name}
      checked={place.isSpendable}
      onChange={setSpendingMoneyAction}
    />
  );
}

/** The bank accounts, cards and wallets Nett follows, and adding one (the same form as onboarding). */
export function AccountsSection({ places }: { places: readonly AccountSummary[] }) {
  return (
    <section id="accounts" aria-labelledby="accounts-title" className="flex scroll-mt-6 flex-col gap-3">
      <SectionHeader id="accounts-title" title="Accounts" />
      <p className="-mt-2 text-sm text-muted-foreground">
        Bank accounts, cards and wallets. Cash and investments live on Home and Plan.
      </p>
      <p className="-mt-2 text-sm text-muted-foreground">
        Safe to spend counts only the accounts switched on here. Leave savings off.
      </p>
      <PlacesList places={places} withCash={false} below={spendingSwitch} />
      <AddAccount banks={institutionOptions('bank')} wallets={institutionOptions('wallet')} />
    </section>
  );
}
