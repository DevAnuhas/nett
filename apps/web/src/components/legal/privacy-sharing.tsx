import { LegalSection } from '@/components/legal/legal-section';
import { Placeholder } from '@/components/legal/placeholder';

/** Privacy (draft, D-108): Who else handles your data, transfers out of Sri Lanka, retention and deletion (Schedule V items 1(g) to 1(i); s. 26 as replaced in 2025). */
export function PrivacySharing() {
  return (
    <>
      <LegalSection id="who-else" title="Who else handles it">
        <p>Nett uses these companies to run the service. They process your data only to provide it:</p>
        <ul>
          <li>
            <strong>Supabase</strong> stores the database, sign-in and your files, in its Mumbai, India region
            (ap-south-1).
          </li>
          <li>
            <strong>Vercel</strong> hosts the web app. Its servers that run Nett are in Mumbai, India; pages
            reach you through its worldwide network.
          </li>
          <li>
            <strong>Resend</strong> sends sign-in emails from the United States. It handles your email address
            and the sign-in email.
          </li>
          <li>
            <strong>Push services</strong> run by your browser’s or phone’s maker (Apple, Google, Mozilla,
            Microsoft) deliver the alerts you turn on. Alerts never contain SMS text or full account numbers.
          </li>
        </ul>
        <p>
          When you connect an agent or app (Settings › Agents), it reads or changes your ledger as you
          allowed. You choose it, and its own terms apply. You can revoke it at any time.
        </p>
        <p>Nett does not sell your data or share it for advertising.</p>
      </LegalSection>

      <LegalSection id="transfers" title="Outside Sri Lanka">
        <p>
          Your data is stored and processed outside Sri Lanka: in India (Supabase, Vercel) and, for sign-in
          emails, in the United States (Resend). Section 26 of the Act, as replaced by Act No. 22 of 2025,
          allows this where the transfer is necessary to provide the service you asked for, or where Nett
          ensures the Act’s protections apply with the safeguards the Data Protection Authority specifies.
        </p>
        <p>
          <Placeholder>
            Owner and counsel to confirm the basis for each transfer, and the safeguards in place with each
            company
          </Placeholder>
        </p>
      </LegalSection>

      <LegalSection id="retention" title="How long it is kept">
        <ul>
          <li>
            Everything in your account stays until you delete it. Start over clears your ledger and keeps your
            account; deleting your account removes everything.
          </li>
          <li>
            When sign-in emails were sent (no address, no account) is kept for a day, to enforce limits.
          </li>
          <li>
            Copies in the database host’s backups: <Placeholder>backup retention period</Placeholder>.
          </li>
          <li>
            Server error logs: <Placeholder>log retention period</Placeholder>. They hold no SMS text, files
            or balances.
          </li>
          <li>
            Sign-in email records at Resend: <Placeholder>email log retention period</Placeholder>.
          </li>
        </ul>
      </LegalSection>

      <LegalSection id="deletion" title="Deleting your account">
        <p>In Settings, Delete account removes your account for good. In order, Nett:</p>
        <ul>
          <li>disconnects your phones, agents, connected apps and alerts;</li>
          <li>deletes your statement files and receipt photos;</li>
          <li>
            deletes your account, with your sign-in, passkeys, ledger, SMS and activity log, and signs you out
            on every device.
          </li>
        </ul>
        <p>
          If it stops partway, Nett says what is already gone, and trying again finishes it. Nothing is kept
          afterwards except what the backups above still hold until they expire. The demo workspace can’t be
          deleted.
        </p>
      </LegalSection>
    </>
  );
}
