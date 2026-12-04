import { ConfirmDemo } from './confirm-demo';
import { DesignSection } from './design-section';
import { Specimen } from './specimen';

/** The ConfirmSheet in its three forms (D-055). The data is synthetic; confirming does nothing. */
export function ConfirmSection() {
  return (
    <DesignSection
      id="confirm"
      title="Confirmations"
      note="Anything that cannot be undone asks first. The sheet states the consequence, the button says the outcome, and focus starts on Cancel (or the phrase field), never on the action."
    >
      <div className="flex flex-wrap gap-4">
        <Specimen label="Default: cannot be taken back">
          <ConfirmDemo
            label="Import statement"
            title="Import this statement?"
            consequence="sample-combank-nov.csv: nett adds every transaction in it that it does not have yet, and checks the balance to the cent. An import cannot be taken back."
            tone="default"
          />
        </Specimen>
        <Specimen label="Destructive">
          <ConfirmDemo
            label="Revoke Synthetic Phone"
            title="Revoke this device?"
            consequence="Its Shortcut stops sending SMS to nett at once. You can add the phone again with a new token."
            tone="destructive"
          />
        </Specimen>
        <Specimen label="Destructive, typed phrase">
          <ConfirmDemo
            label="Start over"
            title="Start over?"
            consequence="Every account, transaction, rule and plan in nett is deleted. Your sign-in stays. This cannot be undone."
            tone="destructive"
            typedPhrase="start over"
          />
        </Specimen>
      </div>
    </DesignSection>
  );
}
