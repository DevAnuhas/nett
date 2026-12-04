import type { Metadata } from 'next';
import { InlineLink } from '@/components/legal/inline-link';
import { LegalPage } from '@/components/legal/legal-page';
import { LegalSection } from '@/components/legal/legal-section';
import { Placeholder } from '@/components/legal/placeholder';

export const metadata: Metadata = { title: 'Terms (draft)' };

/** The terms of use, drafted for the owner's review (D-108). Every sentence is draft wording. */
export default function TermsPage() {
  return (
    <LegalPage title="Terms" lead="The agreement between you and Nett when you use it.">
      <LegalSection id="service" title="What Nett is">
        <p>
          Nett is a personal ledger. It reads the bank SMS your phone forwards and the statements you upload,
          reconciles them to the cent, and asks you about what it can’t file. It runs on the web and as an
          iPhone app. Nett is run by <Placeholder>Owner legal name</Placeholder>.
        </p>
        <p>
          Price: <Placeholder>free, or the price and how it is charged</Placeholder>.
        </p>
      </LegalSection>

      <LegalSection id="not-advice" title="Not financial advice">
        <p>
          Nett shows your own numbers. Safe to spend, savings plans, goals and projected dates are arithmetic
          on what you gave it, not advice about what to do with your money. Nett is not a bank, a broker or a
          licensed adviser. Your bank’s statements are the record; when Nett and your bank disagree, your bank
          is right, and Nett says so.
        </p>
      </LegalSection>

      <LegalSection id="no-bank-logins" title="No bank logins">
        <p>
          Nett never asks for your internet banking username or password, your NIC, or a one-time password,
          and never connects to your bank. It works only with the SMS your phone forwards and the files you
          upload. If anyone asks for your bank details in Nett’s name, it isn’t Nett: don’t give them.
        </p>
      </LegalSection>

      <LegalSection id="account" title="Your account">
        <ul>
          <li>One account is for one person. Use an email address you control.</li>
          <li>
            Keep your devices, phone tokens and agent tokens safe. Anyone holding one can send to, or read,
            your ledger as you allowed it.
          </li>
          <li>You are responsible for the agents and apps you connect, and what they do as you allowed.</li>
          <li>
            You must be at least <Placeholder>minimum age</Placeholder> to use Nett.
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
          <Placeholder>Limits of liability: owner and counsel to write</Placeholder>
        </p>
        <p>
          <Placeholder>
            What is never excluded, as Sri Lankan law requires: owner and counsel to write
          </Placeholder>
        </p>
      </LegalSection>

      <LegalSection id="ending" title="Ending">
        <p>
          You can stop using Nett and delete your account at any time. Nett may suspend or close an account
          that breaks these terms: <Placeholder>notice period and how it is given</Placeholder>.
        </p>
      </LegalSection>

      <LegalSection id="law" title="Governing law">
        <p>
          These terms are governed by the laws of <Placeholder>Sri Lanka</Placeholder>, and disputes go to the
          courts of <Placeholder>city</Placeholder>.
        </p>
      </LegalSection>

      <LegalSection id="changes" title="Changes to these terms">
        <p>
          When the terms change, Nett updates this page and tells you in the app at least{' '}
          <Placeholder>number of days</Placeholder> before the change takes effect. Questions:{' '}
          <Placeholder>contact email</Placeholder>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
