/** The bank and wallet pickers' words (contracts §C names: "Bank" / "Wallet", "Search banks" / "Search wallets"). */
import type { InstitutionKind } from '@nett/core/institutions.ts';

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

export const PICKER_COPY: Readonly<Record<InstitutionKind, PickerCopy>> = {
  bank: {
    label: 'Bank',
    search: 'Search banks',
    list: 'Banks',
    choose: 'Choose a bank',
    none: (query) => `No bank matches “${query}”.`,
  },
  wallet: {
    label: 'Wallet',
    search: 'Search wallets',
    list: 'Wallets',
    choose: 'Choose a wallet',
    none: (query) => `No wallet matches “${query}”.`,
  },
};
