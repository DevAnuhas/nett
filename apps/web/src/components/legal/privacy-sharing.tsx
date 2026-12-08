import { AI_DISCLOSURE } from '@nett/core/ai-disclosure.ts';
import { AI_POLICY } from '@nett/server/ai/config.ts';
import { AiDisclosureCopy } from '@/components/legal/ai-disclosure-copy';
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
            (ap-south-1). It also sends Nett’s sign-in emails, through Supabase Auth’s built-in email service,
            which handles your email address and the sign-in link.
          </li>
          <li>
            <strong>Vercel</strong> hosts the web app. Its servers that run Nett are in Mumbai, India; pages
            reach you through its worldwide network.
          </li>
          <li>
            <strong>Push services</strong> run by your browser’s or phone’s maker (Apple, Google, Mozilla,
            Microsoft) deliver the alerts you turn on. Alerts never contain SMS text or full account numbers.
          </li>
        </ul>
        {/* Not named until it sends. Before sign-in email moves to Resend (United States) with Nett's
            own domain, name Resend here and under Outside Sri Lanka, with what it handles and for how long. */}
        {AI_DISCLOSURE.approved ? (
          <>
            {AI_POLICY.liveInferenceAuthorized ? null : <p>AI features are currently off.</p>}
            <AiDisclosureCopy />
          </>
        ) : null}
        <p>
          When you connect an agent or app (Settings › Agents), it reads or changes your ledger as you
          allowed. You choose it, and its own terms apply. You can revoke it at any time.
        </p>
        <p>Nett does not sell your data or share it for advertising.</p>
      </LegalSection>

      <LegalSection id="transfers" title="Outside Sri Lanka">
        <p>
          Your data is stored and processed outside Sri Lanka, in India (Supabase, Vercel). Section 26 of the
          Act, as replaced by Act No. 22 of 2025, allows this where the transfer is necessary to provide the
          service you asked for, or where Nett ensures the Act’s protections apply with the safeguards the
          Data Protection Authority specifies.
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
            account; deleting your account removes it (below says what is left for a while).
          </li>
          <li>
            Nett’s database keeps no long-term log of your sign-ins: Supabase Auth logs them in its Auth logs
            (below), for a day. If Nett’s database ever keeps such a log, deleting your account removes your
            entries from it.
          </li>
          <li>
            When sign-in emails were sent (no address, no account) is kept for a day, to enforce limits.
          </li>
          <li>
            Logs: on Nett’s current plans, Supabase keeps its logs for a day and Vercel for an hour.
            Supabase’s Auth logs record every sign-in, sign-out and renewal of your sign-in with your IP
            address, user agent, email address and account id. Request logs can hold your IP address and user
            agent, and Nett’s own server logs your account id when deleting your account, or removing your
            files after Start over, fails. None of them hold SMS text, files or balances.
          </li>
          <li>Backups: on Nett’s current plan, Supabase keeps no backups of Nett’s database.</li>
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
          If it stops partway, Nett says what is already gone, and trying again finishes it. If Nett can’t
          confirm the account went, it says so: trying again finishes it, or signs you out if it did.
        </p>
        <p>Afterwards, for a while:</p>
        <ul>
          <li>
            Supabase’s Auth logs keep, for up to a day, your last sign-ins (with your IP address, user agent,
            email address and account id) and the deletion itself, which names your account id and email
            address. Supabase’s other request logs (up to a day) and Vercel’s (up to an hour) can still hold
            your IP address and user agent from your last visits.
          </li>
          <li>
            If a step of the deletion fails, Nett’s server logs your account’s id (a random code, not your
            name or email). Those logs are kept for about an hour.
          </li>
          <li>
            A file still uploading from another tab or device while your account is deleted can be left in
            storage: Nett doesn’t clean such files up on its own yet.
          </li>
        </ul>
        {/* Once the scheduled clean-up of what a deleted account leaves runs (D-107), say how soon it
            removes the files above. */}
        <p>
          No database backup holds your data afterwards: there are none (above). The demo workspace can’t be
          deleted.
        </p>
      </LegalSection>
    </>
  );
}
