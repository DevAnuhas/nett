'use client';
import { SwitchField } from '@/components/nett/switch-field';
import type { PlaceOption } from '@/lib/data/types';
import type { PickerTab } from '@/lib/questions/card';
import { PlacePicker } from './place-picker';

interface PlaceStepProps {
  tab: PickerTab;
  /** null: the lists could not be loaded. */
  places: PlaceOption[] | null;
  onPick: (place: PlaceOption) => void;
  /** The merchant or payee a rule would be for; null when no rule can follow. */
  subject: string | null;
  /** A group answer always saves its rule, so there is nothing to choose. */
  alwaysRule: boolean;
  remember: boolean;
  onRemember: (remember: boolean) => void;
}

/**
 * Something else, on a place tab: the searchable list, then whether the answer becomes a rule
 * (a switch, on by default; or a note when a group's rule is always saved).
 */
export function PlaceStep({
  tab,
  places,
  onPick,
  subject,
  alwaysRule,
  remember,
  onRemember,
}: PlaceStepProps) {
  return (
    <>
      <PlacePicker tab={tab} places={places} onPick={onPick} />
      {subject !== null && alwaysRule ? (
        <p className="rounded-md bg-muted px-3.5 py-3 text-sm text-muted-foreground">
          Saved as a rule for {subject}, so it files every one of them now and next time. You can undo it.
        </p>
      ) : null}
      {subject === null || alwaysRule ? null : (
        <SwitchField
          label={`Remember for ${subject}`}
          hint="Saved as a rule, so the same question does not come back. You can undo it."
          checked={remember}
          onCheckedChange={onRemember}
        />
      )}
    </>
  );
}
