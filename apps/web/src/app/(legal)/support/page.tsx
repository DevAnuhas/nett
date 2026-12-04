import type { Metadata } from 'next';
import { InlineLink } from '@/components/legal/inline-link';
import { LegalPage } from '@/components/legal/legal-page';
import { LegalSection } from '@/components/legal/legal-section';
import { Placeholder } from '@/components/legal/placeholder';

export const metadata: Metadata = { title: 'Help and support (draft)' };

/** How to get help, drafted for the owner's review (D-108). Every sentence is draft wording. */
export default function SupportPage() {
  return (
    <LegalPage
      title="Help and support"
      lead="Getting help, signing in, deleting your account, and where your data lives."
    >
      <LegalSection id="contact" title="Get help">
        <p>
          Email <Placeholder>contact email</Placeholder>. Say what you were doing and what you saw. A
          screenshot helps.
        </p>
        <p>
          Never send your bank password, a one-time password, a full account or card number, or a statement
          file. Nett will never ask for them.
        </p>
      </LegalSection>

      <LegalSection id="sign-in" title="Signing in">
        <ul>
          <li>
            Enter your email on the sign-in page. Nett emails you a sign-in link, and a 6-digit code when the
            page asks for one. Both work once, for 15 minutes.
          </li>
          <li>
            The link works in whichever browser opens it. Before you continue, check that the address on the
            button is yours.
          </li>
          <li>
            “This link was already used or has expired”: some mail apps and link scanners open links before
            you do. Ask for one new email, or sign in with a passkey.
          </li>
          <li>
            The same address can ask for a new email once a minute, and sign-in emails are limited each hour.
            The sign-in page says when you can try again.
          </li>
          <li>
            Add a passkey in Settings once you are signed in, and next time sign in with Face ID, Touch ID or
            your device’s screen lock, with no email.
          </li>
        </ul>
      </LegalSection>

      <LegalSection id="delete" title="Deleting your account">
        <p>
          Go to Settings, then Delete account, and type “delete my account” to confirm. Nett disconnects your
          phones, agents and alerts, deletes your files, then deletes your account and signs you out
          everywhere. It can’t be undone.
        </p>
        <p>
          If it stops partway, Nett tells you what is already gone: try again to finish. If you can’t sign in
          to do it, email <Placeholder>contact email</Placeholder> from the address on your account.
        </p>
        <p>
          To keep your account and only clear your ledger, use Start over in Settings instead.{' '}
          <InlineLink href="/privacy#deletion">What deleting removes</InlineLink>
        </p>
      </LegalSection>

      <LegalSection id="where" title="Where your data lives">
        <p>
          Your ledger, sign-in and files are stored by Supabase in Mumbai, India. The web app is hosted by
          Vercel, and sign-in emails are sent by Resend from the United States. The{' '}
          <InlineLink href="/privacy">Privacy</InlineLink> page has the details.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
