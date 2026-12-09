import type { ReactElement } from 'react';
import { LegalSection } from './legal-section';
import { Placeholder } from './placeholder';

/** Privacy (draft, D-108): why, on what basis, and what Nett decides on its own (Schedule V items 1(c), 1(d), 1(l) and 1(m)). */
export function PrivacyPurposes(): ReactElement {
  return (
    <>
      <LegalSection id="why" title="Why, and on what basis">
        <ul>
          <li>
            <strong>To run your ledger</strong> (read your SMS and statements, reconcile them to the cent, ask
            you about what it can’t file, and show your balances and plans): because you asked for this
            service, and it can’t work without them (Schedule I, item (b), of the Act).
          </li>
          <li>
            <strong>To sign you in and send alerts you turned on:</strong> the same.
          </li>
          <li>
            <strong>To keep your account secure</strong> (the activity log, limits on how often a phone or app
            can send): Nett’s legitimate interest in keeping the service and your data safe (Schedule I, item
            (f)).
          </li>
          <li>
            <strong>To send you news by email,</strong> if you asked for it:{' '}
            <Placeholder>LAWFUL BASIS FOR NEWS EMAIL: OWNER AND COUNSEL TO CONFIRM</Placeholder> (see News
            email).
          </li>
        </ul>
        <p>
          You must give an email address to have an account. Everything else is up to you, but Nett can only
          reconcile what you send it.
        </p>
        <p>
          <Placeholder>OWNER AND COUNSEL TO CONFIRM THE LAWFUL BASIS FOR EACH PURPOSE</Placeholder>
        </p>
      </LegalSection>

      <LegalSection id="automatic" title="What Nett decides on its own">
        <p>
          Nett files payments automatically: by the rules you taught it, by how you filed the same merchant
          before, and by your bank’s own fee and interest lines. These are fixed rules, not a model, and you
          can change or undo any of them. Nett makes no decision about you that has legal or similar effects,
          and it does not profile you for advertising.
        </p>
        <p>
          <Placeholder>HOW THIS SECTION DESCRIBES FILING WITH AI: WORDING TO BE APPROVED</Placeholder> Until
          then, How Nett uses AI, under Who else handles it, is the approved description.
        </p>
      </LegalSection>
    </>
  );
}
