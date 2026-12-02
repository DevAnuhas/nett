/** UI read models built from @nett/server contracts (additive, web-only). */

/** A place the "something else" picker can file a transaction under. */
export interface PlaceOption {
  id: string;
  name: string;
  /** Set for system places, e.g. 'cash_wallet' (the default place for cash spends). */
  systemRole?: string | null;
}

export interface PickerData {
  categories: PlaceOption[];
  incomeSources: PlaceOption[];
  people: PlaceOption[];
  /** Own money places, for "transfer to". */
  accounts: PlaceOption[];
}
