import type { AccountSummary } from '@nett/server/contracts.ts';
import { PlacesList } from '@/components/institutions/places-list';
import { SectionHeader } from '@/components/nett/section-header';
import { AddAccount } from '@/components/onboarding/add-account';
import { institutionOptions } from '@/lib/institutions/options';

/** The bank accounts, cards and wallets nett follows, and adding one (the same form as onboarding). */
export function AccountsSection({ places }: { places: readonly AccountSummary[] }) {
  return (
    <section id="accounts" aria-labelledby="accounts-title" className="flex scroll-mt-6 flex-col gap-3">
      <SectionHeader id="accounts-title" title="Accounts" />
      <p className="-mt-2 text-sm text-muted-foreground">
        Bank accounts, cards and wallets. Cash and investments live on Home and Plan.
      </p>
      <PlacesList places={places} withCash={false} />
      <AddAccount banks={institutionOptions('bank')} wallets={institutionOptions('wallet')} />
    </section>
  );
}
