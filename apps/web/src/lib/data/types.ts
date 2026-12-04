/** UI read models built from @nett/server contracts (additive, web-only). */
import type { AccountKind } from '@nett/core/types.ts';

/** A place the "something else" picker can file a transaction under. */
export interface PlaceOption {
  id: string;
  name: string;
  /** Set for system places, e.g. 'cash_wallet' (the default place for cash spends). */
  systemRole?: string | null;
}

/** An own money place. Its kind and currency decide what can move through it (Add, Settle up). */
export interface MoneyPlaceOption extends PlaceOption {
  kind: AccountKind;
  /** Money places always have one; null only for a place stored without (never offered for money). */
  currency: string | null;
}

export interface PickerData {
  categories: PlaceOption[];
  incomeSources: PlaceOption[];
  people: PlaceOption[];
  /** Own money places, for "transfer to", "Paid from / into" and settling up. */
  accounts: MoneyPlaceOption[];
}

/** What the Add sheet offers: the picker lists, the active projects, and today. */
export interface AddFormData {
  picker: PickerData;
  projects: PlaceOption[];
  /** Today in the owner's time zone, by the server's clock: the default and latest day (D-071). */
  today: string;
}
