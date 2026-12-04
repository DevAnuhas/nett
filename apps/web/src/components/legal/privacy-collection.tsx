import { LegalSection } from '@/components/legal/legal-section';
import { Placeholder } from '@/components/legal/placeholder';

/** Privacy (draft, D-108): Who is responsible, what Nett keeps and where it comes from, why, and what it decides on its own (Schedule V items 1(a) to 1(f), 1(l), 1(m) and 4). */
export function PrivacyCollection() {
  return (
    <>
      <LegalSection id="who" title="Who is responsible">
        <p>
          Nett is run by <Placeholder>Owner legal name</Placeholder>,{' '}
          <Placeholder>postal address</Placeholder>, the controller of your personal data under Sri Lanka’s
          Personal Data Protection Act, No. 9 of 2022, as amended. Write to{' '}
          <Placeholder>contact email</Placeholder> about anything on this page.
        </p>
        <p>
          Data Protection Officer: <Placeholder>name and contact, if one is designated</Placeholder>.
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

      <LegalSection id="sources" title="Where it comes from">
        <p>
          You give Nett your email and everything you type. Bank SMS and statements come from your bank,
          through you: you choose what your phone forwards and which files you upload. They can name other
          people, such as the person you sent a transfer to. Nett keeps those names only as part of your own
          ledger and never contacts them.
        </p>
      </LegalSection>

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
        </ul>
        <p>
          You must give an email address to have an account. Everything else is up to you, but Nett can only
          reconcile what you send it.
        </p>
        <p>
          <Placeholder>Owner and counsel to confirm the lawful basis for each purpose</Placeholder>
        </p>
      </LegalSection>

      <LegalSection id="automatic" title="What Nett decides on its own">
        <p>
          Nett files payments automatically: by the rules you taught it, by how you filed the same merchant
          before, and by your bank’s own fee and interest lines. These are fixed rules, not a model, and you
          can change or undo any of them. Nett makes no decision about you that has legal or similar effects,
          and it does not profile you for advertising.
        </p>
      </LegalSection>
    </>
  );
}
