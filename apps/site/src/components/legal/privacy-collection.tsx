import type { ReactElement } from 'react';
import { LegalSection } from './legal-section';
import { Placeholder } from './placeholder';

/** Privacy (draft, D-108): who is responsible, what Nett keeps and where it comes from (Schedule V items 1(a), 1(b), 1(e) and 4). */
export function PrivacyCollection(): ReactElement {
  return (
    <>
      <LegalSection id="who" title="Who is responsible">
        <p>
          Nett is run by <Placeholder>LEGAL ENTITY NAME</Placeholder>,{' '}
          <Placeholder>REGISTERED ADDRESS</Placeholder>, the controller of your personal data under Sri
          Lanka’s Personal Data Protection Act, No. 9 of 2022, as amended. Write to{' '}
          <Placeholder>CONTACT EMAIL</Placeholder> about anything on this page.
        </p>
        <p>
          Data Protection Officer: <Placeholder>NAME AND CONTACT, IF ONE IS DESIGNATED</Placeholder>.
        </p>
      </LegalSection>

      <LegalSection id="what" title="What Nett keeps">
        <ul>
          <li>
            <strong>Your account:</strong> your email address, your settings (name, time zone, alert times)
            and when you signed in.
          </li>
          <li>
            <strong>Passkeys:</strong> only their public keys. The private key never leaves your device.
          </li>
          <li>
            <strong>Bank SMS</strong> that your phone forwards: the text, who sent it and when. Nett keeps a
            text only when it is an alert from a bank you added. One-time passwords are dropped before
            anything is stored, and texts from anyone else are never stored.
          </li>
          <li>
            <strong>Statement files and receipt photos</strong> you upload, in private storage only Nett’s
            servers can read.
          </li>
          <li>
            <strong>Your ledger:</strong> accounts, transactions, categories, the people you share bills with,
            questions and your answers, rules, plans, goals and investments.
          </li>
          <li>
            <strong>Your subscription:</strong> whether it is active, the kind of period it is in (a trial or
            a paid month) and when that ends. Nett never receives your card or payment details: Apple takes
            the payment.
          </li>
          <li>
            <strong>An activity log</strong> of what happened in your account and who did it (you, your phone,
            an agent, a scheduled job). It never holds SMS text.
          </li>
          <li>
            <strong>Phone and agent tokens:</strong> never the token itself. Nett keeps a one-way hash of
            each, its first 12 characters so you can tell them apart (the kind of token and 3 random
            characters, far too few to use it), its name, and when it was made, last used, revoked and, for an
            agent token, when it expires.
          </li>
          <li>
            <strong>Alert subscriptions:</strong> the address your browser or iPhone gave Nett for sending you
            alerts, and for a browser, its user agent (which browser and system it is).
          </li>
          <li>
            <strong>Technical data:</strong> your IP address and your browser’s or app’s user agent, each time
            you use Nett. Supabase Auth keeps them with each signed-in session, and logs each sign-in,
            sign-out and renewal of your sign-in, with your email address and account id, in Supabase’s Auth
            logs. Those logs, and Supabase’s and Vercel’s request logs, hold them for a short while (see How
            long it is kept).
          </li>
        </ul>
        <p>
          Nett never asks for your internet banking password, your NIC or a one-time password, and never
          connects to your bank. It reads only what you send it.
        </p>
      </LegalSection>

      <LegalSection id="website" title="This website">
        <p>
          This website has no sign-in. It sets no cookies and runs no analytics or advertising trackers. Like
          any website, its host (Vercel) sees your IP address and your browser’s user agent in its request
          logs when you open a page.
        </p>
      </LegalSection>

      <LegalSection id="sources" title="Where it comes from">
        <p>
          You give Nett your email and everything you type. Bank SMS and statements come from your bank,
          through you: you choose what your phone forwards and which files you upload. They can name other
          people, such as the person you sent a transfer to. Nett keeps those names only as part of your own
          ledger and never contacts them.
        </p>
        <p>
          If you sign in with Apple or Google, they tell Nett the email address of that account (Apple can
          give a private relay address instead) and confirm that it is you.{' '}
          <Placeholder>WHAT ELSE APPLE AND GOOGLE PASS ON AT SIGN-IN: TO CONFIRM</Placeholder>
        </p>
      </LegalSection>
    </>
  );
}
