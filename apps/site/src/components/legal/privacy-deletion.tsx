import type { ReactElement } from 'react';
import { LegalSection } from './legal-section';
import { Placeholder } from './placeholder';

/** Privacy (draft, D-108): what deleting an account removes, in order, and what is left for a while. */
export function PrivacyDeletion(): ReactElement {
  return (
    <LegalSection id="deletion" title="Deleting your account">
      <p>In Settings, Delete account removes your account for good. In order, Nett:</p>
      <ul>
        <li>disconnects your phones, agents, connected apps and alerts;</li>
        <li>deletes your statement files and receipt photos;</li>
        <li>
          deletes your account, with your sign-in, passkeys, ledger, SMS and activity log, and signs you out
          on every device;
        </li>
        <li>asks RevenueCat to delete its record of your subscription, and tries again if that fails.</li>
      </ul>
      <p>
        Deleting your Nett account does not cancel a subscription you bought in the App Store: only you can,
        in your Apple account. While a subscription is live, Nett says so before it deletes anything.
      </p>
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
          If a step of the deletion fails, Nett’s server logs your account’s id (a random code, not your name
          or email). Those logs are kept for about an hour.
        </li>
        <li>
          A file still uploading from another tab or device while your account is deleted can be left in
          storage: Nett doesn’t clean such files up on its own yet.
        </li>
        <li>
          <Placeholder>WHAT DELETING YOUR ACCOUNT DOES TO A NEWS SUBSCRIPTION: TO CONFIRM</Placeholder>
        </li>
      </ul>
      <p>
        No database backup holds your data afterwards: there are none (above). The demo workspace can’t be
        deleted.
      </p>
    </LegalSection>
  );
}
