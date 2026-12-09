/**
 * The pickers' words, by the kind of place being added (contracts §C names: "Bank" / "Bank or card"
 * / "Wallet", "Search banks" / "Search banks and cards" / "Search wallets").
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

export const PICKER_COPY: Readonly<Record<AccountKindChoice, PickerCopy>> = {
  bank: {
    label: 'Bank',
    search: 'Search banks',
    list: 'Banks',
    choose: 'Choose a bank',
    none: (query) => `No bank matches “${query}”.`,
  },
  credit_card: {
    label: 'Bank or card',
    search: 'Search banks and cards',
    list: 'Banks and cards',
    choose: 'Choose a bank or card',
    none: (query) => `No bank or card matches “${query}”.`,
  },
  wallet: {
    label: 'Wallet',
    search: 'Search wallets',
    list: 'Wallets',
    choose: 'Choose a wallet',
    none: (query) => `No wallet matches “${query}”.`,
  },
};
