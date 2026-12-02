import { NativeSelect } from '@/components/nett/native-select';
import { TextField } from '@/components/nett/text-field';
import type { AccountKindChoice } from '@/lib/onboarding/account-input';

interface AccountFieldsProps {
  kind: AccountKindChoice;
  banks: readonly { value: string; label: string }[];
}

/** Bank, name, card ending (matches SMS) and account number (matches statements). */
export function AccountFields({ kind, banks }: AccountFieldsProps) {
  return (
    <>
      <NativeSelect
        id="account-bank"
        name="bankCode"
        label="Bank"
        options={banks}
        defaultValue={banks[0]?.value}
      />
      <TextField
        id="account-name"
        name="name"
        label="Account name"
        placeholder={kind === 'bank' ? 'Everyday account' : 'Credit card'}
      />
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
    </>
  );
}
