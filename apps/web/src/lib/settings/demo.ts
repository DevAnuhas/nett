/**
 * Settings in the shared demo workspace (design review 2): adding a device, an agent token or a
 * passkey is refused by the server there (assertNotDemo), so the controls are not offered at all.
 * A section left with nothing in it says so in one quiet line instead of looking broken. Pure.
 */
export interface SectionActions {
  canAdd: boolean;
  note: string | null;
}

export function sectionActions(isDemo: boolean, itemCount: number): SectionActions {
  if (!isDemo) return { canAdd: true, note: null };
  return { canAdd: false, note: itemCount === 0 ? 'Not available in the demo.' : null };
}
