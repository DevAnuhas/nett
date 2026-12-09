/**
 * The pickers' words, by the kind of place being added (contracts §C names: "Bank" / "Wallet",
 * "Search banks" / "Search wallets"). A credit card names its bank, so it reads as a bank account
 * does (D-130).
 */
import type { AccountKindChoice } from '@/lib/onboarding/account-input';

interface PickerCopy {
  /** The field's label and the combobox's accessible name. */
  label: string;
  /** The search field's accessible name and placeholder. */
  search: string;
  /** The listbox's accessible name. */
  list: string;
  /** Shown in the trigger before anything is chosen, and the sheet's title. */
  choose: string;
  none: (query: string) => string;
}

const BANK: PickerCopy = {
  label: 'Bank',
  search: 'Search banks',
  list: 'Banks',
  choose: 'Choose a bank',
  none: (query) => `No bank matches “${query}”.`,
};

export const PICKER_COPY: Readonly<Record<AccountKindChoice, PickerCopy>> = {
  bank: BANK,
  credit_card: BANK,
  wallet: {
    label: 'Wallet',
    search: 'Search wallets',
    list: 'Wallets',
    choose: 'Choose a wallet',
    none: (query) => `No wallet matches “${query}”.`,
  },
};
