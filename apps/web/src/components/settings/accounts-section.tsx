import type { AccountSummary } from '@nett/server/contracts.ts';
import { SectionHeader } from '@/components/nett/section-header';
import { AddAccount } from '@/components/onboarding/add-account';
import { setSpendingMoneyAction } from '@/lib/actions/accounts';
import { institutionOptions } from '@/lib/institutions/options';
import { SpendingAccounts } from './spending-accounts';

/**
 * The bank accounts, cards, wallets and cash Nett follows, each with its spending-money switch (cards
 * have none), and adding one (the same form as onboarding).
 */
export function AccountsSection({ places }: { places: readonly AccountSummary[] }) {
  return (
    <section id="accounts" aria-labelledby="accounts-title" className="flex scroll-mt-6 flex-col gap-3">
      <SectionHeader id="accounts-title" title="Accounts" />
      <SpendingAccounts places={places} onSpendingChange={setSpendingMoneyAction} />
      <AddAccount banks={institutionOptions('bank')} wallets={institutionOptions('wallet')} />
    </section>
  );
}
