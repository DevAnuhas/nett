import type { ReactElement } from 'react';
import { InlineLink } from '@/components/ui/inline-link';
import { LegalSection } from './legal-section';
import { Placeholder } from './placeholder';

/** Privacy (draft, D-108): security, your rights and how to use them, children, and changes (Schedule V items 1(j) and 1(k); ss. 13 to 19). */
export function PrivacyRights(): ReactElement {
  return (
    <>
      <LegalSection id="security" title="How it is protected">
        <ul>
          <li>
            Each account’s rows are walled off by the database itself, so one account can’t read another’s.
          </li>
          <li>
            Phone and agent tokens are never stored whole: Nett keeps a one-way hash and the first characters
            for display. One-time passwords are never stored.
          </li>
          <li>Your files are private and shown to you only through links that expire within minutes.</li>
          <li>
            The web app and the iPhone app check on every request that your sign-in is still live, so one that
            has ended stops working at once.
          </li>
          <li>
            Sign out (Settings) ends your sign-ins in every browser and on the iPhone app, and the sessions of
            apps you connected: they can’t renew their access, and what they already hold stops working within
            an hour. It doesn’t disconnect phones that forward your SMS or agent tokens, and connected apps
            stay listed: revoke them in Settings.
          </li>
        </ul>
        <p>
          If a breach affects your data, Nett will tell the Data Protection Authority and, where its rules
          require, you.
        </p>
      </LegalSection>

      <LegalSection id="rights" title="Your rights">
        <p>Under Part II of the Act you can ask Nett to:</p>
        <ul>
          <li>
            confirm whether it processes your data, let you see it, and give you the information on this page;
          </li>
          <li>
            stop processing that relies on your consent, at any time, without affecting what came before;
          </li>
          <li>stop processing that relies on its legitimate interest;</li>
          <li>correct or complete your data;</li>
          <li>erase your data (you can also delete your account yourself, above);</li>
          <li>review a decision made only by automatic processing.</li>
        </ul>
        <p>
          Write to <Placeholder>CONTACT EMAIL</Placeholder>. Nett answers in writing within one month. If it
          needs longer, it tells you before the month ends, and never takes more than three months in all.
          Requests are free. If Nett refuses, it says why, and you can appeal to the Data Protection Authority
          of Sri Lanka.
        </p>
        <p>
          You can also complain to the Authority at any time:{' '}
          <InlineLink href="https://www.dpa.gov.lk">dpa.gov.lk</InlineLink>.
        </p>
      </LegalSection>

      <LegalSection id="children" title="Children">
        <p>
          Nett is not for children. You must be at least <Placeholder>MINIMUM AGE</Placeholder> to use it.
        </p>
      </LegalSection>

      <LegalSection id="changes" title="Changes to this page">
        <p>
          When Nett changes how it handles your data, it updates this page and tells you in the app before the
          change takes effect. See also the <InlineLink href="/terms">Terms</InlineLink> and{' '}
          <InlineLink href="/support">Help and support</InlineLink>.
        </p>
      </LegalSection>
    </>
  );
}
