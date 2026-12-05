import { PlacesList } from '@/components/institutions/places-list';
import { ErrorState } from '@/components/nett/error-state';
import { loadBalances } from '@/lib/data/home';
import { institutionOptions } from '@/lib/institutions/options';
import { AddAccount } from './add-account';

/** Step 1: the bank accounts, cards and wallets Nett should follow. Cash exists from the start. */
export async function AccountsStep() {
  const balances = await loadBalances();
  if (!balances.ok) return <ErrorState error={balances.error} />;
  return (
    <div className="flex flex-col gap-4">
      <PlacesList places={balances.data} withCash />
      <AddAccount banks={institutionOptions('bank')} wallets={institutionOptions('wallet')} />
    </div>
  );
}
