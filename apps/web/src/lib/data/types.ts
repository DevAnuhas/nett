/** UI read models built from @nett/server contracts (additive, web-only). */

/** A place the "something else" picker can file a transaction under. */
export interface PlaceOption {
  id: string;
  name: string;
}

export interface PickerData {
  categories: PlaceOption[];
  incomeSources: PlaceOption[];
  people: PlaceOption[];
  /** Own money places, for "transfer to". */
  accounts: PlaceOption[];
}
