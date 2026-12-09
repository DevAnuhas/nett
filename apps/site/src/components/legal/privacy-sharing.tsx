import { AI_DISCLOSURE } from '@nett/core/ai-disclosure.ts';
import type { ReactElement } from 'react';
import { AiDisclosureCopy } from './ai-disclosure-copy';
import { LegalSection } from './legal-section';
import { Placeholder } from './placeholder';

/** Privacy (draft, D-108): who else handles your data, each named with what it does for Nett (Schedule V item 1(g)). */
export function PrivacySharing(): ReactElement {
  return (
    <LegalSection id="who-else" title="Who else handles it">
      <p>Nett uses these companies to run the service. They process your data only to provide it:</p>
      <ul>
        <li>
          <strong>Supabase</strong> stores the database, sign-in and your files, in its Mumbai, India region
          (ap-south-1).
        </li>
        <li>
          <strong>Vercel</strong> hosts the web app and this website. Its servers that run Nett are in Mumbai,
          India; pages reach you through its worldwide network.
        </li>
        <li>
          <strong>OpenAI</strong>, in the United States, runs the AI that suggests how to file a payment. How
          Nett uses AI, below, says exactly what is sent.
        </li>
        <li>
          <strong>Resend</strong> sends Nett’s email: sign-in codes and links, and news if you asked for it.
          It handles your email address and the message. News email, below, says what else it holds for news.{' '}
          <Placeholder>WHERE RESEND PROCESSES DATA, AND FOR HOW LONG: TO CONFIRM</Placeholder>
        </li>
        <li>
          <strong>RevenueCat</strong> keeps the status of your subscription against your account’s id, a
          random code. Nett sends it nothing else: no name, email, bank or balance. It also receives what the
          purchase itself carries from the App Store: the store transaction, your storefront country and your
          device’s IP address. <Placeholder>WHERE REVENUECAT PROCESSES DATA: TO CONFIRM</Placeholder>
        </li>
        <li>
          <strong>Apple</strong> takes App Store purchases, and signs you in if you choose Sign in with Apple.
        </li>
        <li>
          <strong>Google</strong> signs you in if you choose Google sign-in.
        </li>
        <li>
          <strong>Cloudflare</strong> forwards the email you send to support@nettsavings.com and
          hello@nettsavings.com on to Nett’s inbox.
        </li>
        <li>
          <strong>Push services</strong> run by your browser’s or phone’s maker (Apple, Google, Mozilla,
          Microsoft) deliver the alerts you turn on. Alerts never contain SMS text or full account numbers.
        </li>
      </ul>
      {AI_DISCLOSURE.approved ? <AiDisclosureCopy /> : null}
      <p>
        <Placeholder>ANY FURTHER WORDING ABOUT AI, ONCE APPROVED</Placeholder>
      </p>
      <p>
        When you connect an agent or app (Settings › Agents), it reads or changes your ledger as you allowed.
        You choose it, and its own terms apply. You can revoke it at any time.
      </p>
      <p>Nett does not sell your data or share it for advertising.</p>
    </LegalSection>
  );
}
