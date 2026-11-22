import { PARSERS } from '@nett/core/parsers/index.ts';
import { ErrorState } from '@/components/nett/error-state';
import { loadBalances } from '@/lib/data/home';
import { accountDetail } from '@/lib/format/account';
import { AddAccount } from './add-account';

const BANKS = PARSERS.map((p) => ({ value: p.bankCode, label: p.displayName }));

/** Step 1: the bank accounts and cards nett should follow. Cash exists from the start. */
export async function AccountsStep() {
  const balances = await loadBalances();
  if (!balances.ok) return <ErrorState error={balances.error} />;
  const places = balances.data.filter(
    (a) => a.kind === 'bank' || a.kind === 'credit_card' || a.kind === 'cash',
  );
  return (
    <div className="flex flex-col gap-4">
      {places.length === 0 ? null : (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {places.map((a) => (
            <li key={a.id} className="flex flex-col px-4 py-3">
              <span className="font-medium">{a.name}</span>
              <span className="text-sm text-subtle">{accountDetail(a)}</span>
            </li>
          ))}
        </ul>
      )}
      <AddAccount banks={BANKS} />
    </div>
  );
}
