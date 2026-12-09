import type { ReactElement } from 'react';
import { LegalSection } from './legal-section';
import { Placeholder } from './placeholder';

/**
 * Privacy (draft): news email (D-176). Who gets it, what Resend holds for it and what it never
 * holds, how to stop it, and the record of consent Nett keeps. For lawyer review like the rest; the
 * question of whether a box ticked by default is consent under the Act is left visibly open.
 */
export function PrivacyNews(): ReactElement {
  return (
    <LegalSection id="news" title="News email">
      <p>Nett sends news by email only to people who asked for it. There are two ways to ask:</p>
      <ul>
        <li>
          <strong>On this website.</strong> You type your address into the form at the foot of a page. Nett
          sends one email to check the address is yours, and subscribes it only when you press the button in
          that email. Until then the address is kept as an unconfirmed request, apart from the list.{' '}
          <Placeholder>HOW LONG AN UNCONFIRMED ADDRESS IS KEPT: TO CONFIRM</Placeholder>
        </li>
        <li>
          <strong>In the apps.</strong> When you save your account, a box to get tips for your banks and Nett
          news is ticked. Leave it and you are subscribed; untick it and Nett sends none.{' '}
          <Placeholder>
            OWNER AND COUNSEL TO CONFIRM WHETHER A BOX TICKED BY DEFAULT IS CONSENT UNDER THE ACT
          </Placeholder>
        </li>
      </ul>
      <p>
        <strong>What you get:</strong> a welcome email, tips that fit the banks you picked and the setup steps
        you have left, and occasional product news.
      </p>
      <p>
        <strong>What Resend holds for news:</strong> your email address, the codes of the banks you picked
        when you set Nett up, and how far through setup you are. Nothing else: never an amount, your salary,
        your payday, a balance or anything from your ledger.
      </p>
      <p>
        <strong>How to stop:</strong> every news email has an unsubscribe link that works with one press, and
        Settings in the apps has a switch. Stopping news never affects sign-in email, and sign-in email never
        adds you to news.
      </p>
      <p>
        <strong>The record Nett keeps:</strong> when you agreed, where (this website, setting up the app, or
        Settings), which wording you were shown, and when you withdrew, if you did. The website’s form also
        sees your IP address, to limit how often it can be used.{' '}
        <Placeholder>
          HOW LONG THE CONSENT RECORD AND THE FORM’S IP ADDRESSES ARE KEPT: TO CONFIRM
        </Placeholder>
      </p>
    </LegalSection>
  );
}
