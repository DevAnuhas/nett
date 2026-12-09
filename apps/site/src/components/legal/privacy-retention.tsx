import type { ReactElement } from 'react';
import { LegalSection } from './legal-section';
import { Placeholder } from './placeholder';

/** Privacy (draft, D-108): transfers out of Sri Lanka and how long things are kept (Schedule V items 1(h) and 1(i); s. 26 as replaced in 2025). */
export function PrivacyRetention(): ReactElement {
  return (
    <>
      <LegalSection id="transfers" title="Outside Sri Lanka">
        <p>
          Your data is stored and processed outside Sri Lanka: in India (Supabase, Vercel) and in the United
          States (OpenAI).{' '}
          <Placeholder>
            WHERE RESEND, REVENUECAT, APPLE, GOOGLE AND CLOUDFLARE PROCESS IT: TO CONFIRM
          </Placeholder>{' '}
          Section 26 of the Act, as replaced by Act No. 22 of 2025, allows this where the transfer is
          necessary to provide the service you asked for, or where Nett ensures the Act’s protections apply
          with the safeguards the Data Protection Authority specifies.
        </p>
        <p>
          <Placeholder>
            OWNER AND COUNSEL TO CONFIRM THE BASIS FOR EACH TRANSFER, AND THE SAFEGUARDS IN PLACE WITH EACH
            COMPANY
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
          <li>
            <Placeholder>
              HOW LONG OPENAI, RESEND, REVENUECAT AND CLOUDFLARE KEEP WHAT THEY HANDLE: TO CONFIRM
            </Placeholder>
          </li>
        </ul>
      </LegalSection>
    </>
  );
}
