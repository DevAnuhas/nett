import { OptionButton } from '@/components/nett/option-button';
import { DesignSection } from './design-section';
import { Specimen } from './specimen';

export function OptionSection() {
  return (
    <DesignSection
      id="options"
      title="Answer options"
      note="The best guess starts selected in mint, so one tap or Enter answers. Voiding needs a second tap because it cannot be undone. Something else opens a picker."
    >
      <div className="grid max-w-3xl gap-6 md:grid-cols-2">
        <Specimen label="Best guess, selected" className="[&>div]:w-full">
          <OptionButton label="Groceries" hint="Like your last 2 visits" selected bestGuess shortcut={1} />
        </Specimen>
        <Specimen label="Other choice" className="[&>div]:w-full">
          <OptionButton label="Eating out" shortcut={2} />
        </Specimen>
        <Specimen label="Destructive, armed" className="[&>div]:w-full">
          <OptionButton label="It was cancelled" armed shortcut={1} />
        </Specimen>
        <Specimen label="Something else" className="[&>div]:w-full">
          <OptionButton label="Something else" variant="other" />
        </Specimen>
        <Specimen label="Disabled while saving" className="[&>div]:w-full">
          <OptionButton label="Shopping" disabled shortcut={3} />
        </Specimen>
      </div>
    </DesignSection>
  );
}
