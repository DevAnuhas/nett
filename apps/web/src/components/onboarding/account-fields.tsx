'use client';
import { useState } from 'react';
import { InstitutionPicker } from '@/components/institutions/institution-picker';
import { AmountField } from '@/components/nett/amount-field';
import { TextField } from '@/components/nett/text-field';
import { ChoiceToggle } from '@/components/plan/forms/choice-toggle';
import type { InstitutionOption } from '@/lib/institutions/filter';
import type { AccountKindChoice, WalletCurrency } from '@/lib/onboarding/account-input';

interface AccountFieldsProps {
  kind: AccountKindChoice;
  /** Each kind of place's choices: banks, banks and card networks, or wallets (D-130). */
  institutions: Readonly<Record<AccountKindChoice, readonly InstitutionOption[]>>;
}

const NAME_PLACEHOLDER: Record<AccountKindChoice, string> = {
  bank: 'Everyday account',
  credit_card: 'Credit card',
  wallet: 'PayPal',
};

const BALANCE_HINT: Record<AccountKindChoice, string> = {
  bank: 'Optional. What the account holds today; your first statement sets it to the cent.',
  credit_card: 'Optional. What you owe on the card today; your first statement sets it to the cent.',
  wallet: 'Optional. What the wallet holds today.',
};

const CURRENCIES = [
  { value: 'LKR', label: 'Rupees' },
  { value: 'USD', label: 'US dollars' },
] as const;

/**
 * Bank, bank or card network, or wallet, then the name, and for accounts and cards the card ending (matches SMS) and account number
 * (matches statements); a wallet has neither (nothing reads it from SMS or statements) but holds
 * rupees or dollars. Then the starting balance, in that currency.
 */
export function AccountFields({ kind, institutions }: AccountFieldsProps) {
  const wallet = kind === 'wallet';
  const [walletCurrency, setWalletCurrency] = useState<WalletCurrency>('LKR');
  const currency = wallet ? walletCurrency : 'LKR';
  return (
    <>
      {/* Keyed by kind: what was chosen for one kind of place is never carried over to another. */}
      <InstitutionPicker key={kind} kind={kind} options={institutions[kind]} name="bankCode" />
      <TextField id="account-name" name="name" label="Account name" placeholder={NAME_PLACEHOLDER[kind]} />
      {wallet ? (
        <>
          <ChoiceToggle
            label="Currency"
            options={CURRENCIES}
            value={walletCurrency}
            onChange={setWalletCurrency}
          />
          <input type="hidden" name="currency" value={walletCurrency} />
        </>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            id="account-card"
            name="cardLast4"
            label="Card ending"
            inputMode="numeric"
            maxLength={4}
            hint="The 4 digits bank SMS show."
          />
          <TextField
            id="account-number"
            name="accountNumber"
            label="Account number"
            inputMode="numeric"
            hint="From a statement. Matches statement files."
          />
        </div>
      )}
      {/* Keyed by currency: a typed amount is not silently re-read in another currency. */}
      <AmountField
        key={currency}
        label="Starting balance"
        name="startingBalance"
        currency={currency}
        hint={BALANCE_HINT[kind]}
      />
    </>
  );
}
