import type { ReactElement } from 'react';
import { InlineLink } from '@/components/ui/inline-link';
import { LegalSection } from './legal-section';
import { Placeholder } from './placeholder';

/** Terms (draft, D-108): your account, acceptable use, your data, and the parts only counsel can write. */
export function TermsRules(): ReactElement {
  return (
    <>
      <LegalSection id="account" title="Your account">
        <ul>
          <li>One account is for one person. Use an email address you control.</li>
          <li>
            Keep your devices, phone tokens and agent tokens safe. Anyone holding one can send to, or read,
            your ledger as you allowed it.
          </li>
          <li>You are responsible for the agents and apps you connect, and what they do as you allowed.</li>
          <li>
            You must be at least <Placeholder>MINIMUM AGE</Placeholder> to use Nett.
          </li>
        </ul>
      </LegalSection>

      <LegalSection id="acceptable-use" title="Acceptable use">
        <p>Don’t use Nett to:</p>
        <ul>
          <li>store other people’s financial data without the right to;</li>
          <li>break the law, or help anyone else break it;</li>
          <li>
            get into accounts, data or systems that aren’t yours, or test Nett’s security without permission;
          </li>
          <li>overload the service, or get around its limits;</li>
          <li>copy, resell or rebuild the service from it.</li>
        </ul>
      </LegalSection>

      <LegalSection id="your-data" title="Your data">
        <p>
          Your data stays yours. Nett uses it only to run the service for you, as the{' '}
          <InlineLink href="/privacy">Privacy</InlineLink> page says. You can clear your ledger with Start
          over, or delete your account and everything in it from Settings, at any time.
        </p>
      </LegalSection>

      <LegalSection id="availability" title="Availability and changes to Nett">
        <p>
          Nett is provided as it is. It may be unavailable at times, and features may change or stop. Nett
          tells you in the app before a change that takes something away from you.
        </p>
      </LegalSection>

      <LegalSection id="liability" title="Liability">
        <p>
          <Placeholder>LIMITS OF LIABILITY: OWNER AND COUNSEL TO WRITE</Placeholder>
        </p>
        <p>
          <Placeholder>
            WHAT IS NEVER EXCLUDED, AS THE GOVERNING LAW REQUIRES: OWNER AND COUNSEL TO WRITE
          </Placeholder>
        </p>
      </LegalSection>

      <LegalSection id="ending" title="Ending">
        <p>
          You can stop using Nett and delete your account at any time. Nett may suspend or close an account
          that breaks these terms: <Placeholder>NOTICE PERIOD AND HOW IT IS GIVEN</Placeholder>.
        </p>
      </LegalSection>

      <LegalSection id="law" title="Governing law">
        <p>
          These terms are governed by <Placeholder>GOVERNING LAW</Placeholder>, and disputes go to{' '}
          <Placeholder>COURTS AND PLACE</Placeholder>.
        </p>
      </LegalSection>

      <LegalSection id="changes" title="Changes to these terms">
        <p>
          When the terms change, Nett updates this page and tells you in the app at least{' '}
          <Placeholder>NUMBER OF DAYS</Placeholder> before the change takes effect. Questions:{' '}
          <Placeholder>CONTACT EMAIL</Placeholder>.
        </p>
      </LegalSection>
    </>
  );
}
