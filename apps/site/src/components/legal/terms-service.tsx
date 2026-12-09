import type { ReactElement } from 'react';
import { LegalSection } from './legal-section';
import { Placeholder } from './placeholder';

/** Terms (draft, D-108): what Nett is, the subscription, and what it is not. No price: the App Store shows it. */
export function TermsService(): ReactElement {
  return (
    <>
      <LegalSection id="service" title="What Nett is">
        <p>
          Nett is a personal ledger. It reads the bank SMS your phone forwards and the statements you upload,
          reconciles them to the cent, and asks you about what it can’t file. It runs on the web and as an
          iPhone app. Nett is run by <Placeholder>LEGAL ENTITY NAME</Placeholder>,{' '}
          <Placeholder>REGISTERED ADDRESS</Placeholder>.
        </p>
      </LegalSection>

      <LegalSection id="subscription" title="The subscription">
        <ul>
          <li>
            Nett is a monthly subscription with a 14-day free trial. You buy it in the iPhone app, through the
            App Store.
          </li>
          <li>The App Store shows the price before you subscribe. This page states none.</li>
          <li>
            The subscription renews each month until you cancel it. You manage and cancel it in your Apple
            account, not in Nett.
          </li>
          <li>
            Without an active subscription, only Settings opens. There you can still see your subscription,
            restore a purchase, export your data, sign out and delete your account. Bank SMS your phone
            forwards keep being stored, so your ledger is complete when you come back.
          </li>
          <li>
            Deleting your Nett account does not cancel the subscription: cancel it in your Apple account
            first.
          </li>
        </ul>
        <p>
          <Placeholder>
            REFUNDS, AND WHAT HAPPENS WHEN THE PRICE CHANGES: OWNER AND COUNSEL TO WRITE. APPLE’S TERMS APPLY
            TO THE PURCHASE
          </Placeholder>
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
    </>
  );
}
