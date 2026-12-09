import type { ReactElement } from 'react';
import { InlineLink } from '@/components/ui/inline-link';
import { institutionsRead } from '@/lib/institutions';
import { SUPPORT_EMAIL } from '@/lib/site';
import { LegalSection } from './legal-section';

/** Help (draft, D-108): how to reach Nett, the guides, signing in, deleting an account, and where data lives. */
export function SupportContent(): ReactElement {
  const readNames = institutionsRead()
    .map((institution) => institution.name)
    .join(', ');
  return (
    <>
      <LegalSection id="contact" title="Get help">
        <p>
          Email <InlineLink href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</InlineLink>. Say what you were
          doing and what you saw. A screenshot helps.
        </p>
        <p>
          Never send your bank password, a one-time password, a full account or card number, or a statement
          file. Nett will never ask for them.
        </p>
      </LegalSection>

      <LegalSection id="guides" title="Guides">
        <ul>
          <li>
            <InlineLink href="/download">Get Nett on your iPhone</InlineLink>: where the app stands, and where
            Nett runs in a browser.
          </li>
          <li>
            <InlineLink href="/mcp">Connect your own AI agent</InlineLink>: the address, the two ways to
            connect, and how to stop it.
          </li>
          <li>
            <InlineLink href="/mcp/tools">MCP tool reference</InlineLink>: every tool an agent can call.
          </li>
        </ul>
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
          <li>Signed up with Apple or Google? Sign in the same way again.</li>
          <li>
            Add a passkey in Settings once you are signed in, and next time sign in with Face ID, Touch ID or
            your device’s screen lock, with no email.
          </li>
        </ul>
      </LegalSection>

      <LegalSection id="bank-texts" title="Bank texts are not showing up">
        <ol>
          <li>
            Check your bank is one Nett reads texts from today: {readNames}. Accounts at any other bank are
            kept by statement or by hand.
          </li>
          <li>
            On your iPhone, open Nett, then Settings, then Connect your iPhone, and choose Send a test. It
            says whether your phone can reach Nett.
          </li>
          <li>
            The automation arrives switched off. Turn it on in the Shortcuts app, as the guide in Nett walks
            you through.
          </li>
          <li>
            A text Nett is unsure about is kept aside, not lost: Questions lists it under “Bank messages kept
            aside”.
          </li>
        </ol>
      </LegalSection>

      <LegalSection id="statement-held" title="A statement was held">
        <p>
          Nett checks that every row of a statement adds up and that its balance agrees to the cent. If
          anything is off, nothing changes and you see exactly why. Your ledger is as it was, so you can
          import the file again once it is right.
        </p>
      </LegalSection>

      <LegalSection id="no-number" title="Safe to spend shows no number">
        <p>
          Nett shows no number until it has seen a payday, because a guess would be worse than nothing. It
          appears once your pay arrives, or once you tell Nett your payday and pay in Plan.
        </p>
      </LegalSection>

      <LegalSection id="delete" title="Deleting your account">
        <p>
          Go to Settings, then Delete account, and type “delete my account” to confirm. Nett disconnects your
          phones, agents and alerts, deletes your files, then deletes your account and signs you out
          everywhere. It can’t be undone.
        </p>
        <p>
          If it stops partway, Nett tells you what is already gone: try again to finish. If you can’t sign in
          to do it, email <InlineLink href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</InlineLink> from the
          address on your account.
        </p>
        <p>
          To keep your account and only clear your ledger, use Start over in Settings instead.{' '}
          <InlineLink href="/privacy#deletion">What deleting removes</InlineLink>
        </p>
      </LegalSection>

      <LegalSection id="where" title="Where your data lives">
        <p>
          Your ledger, sign-in and files are stored by Supabase in Mumbai, India. The web app and this website
          are hosted by Vercel. The <InlineLink href="/privacy">Privacy</InlineLink> page has the details.
        </p>
        <p>
          To ask for a copy of your data, or for something to be corrected, write to{' '}
          <InlineLink href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</InlineLink>. Nett answers within one
          month.
        </p>
      </LegalSection>
    </>
  );
}
