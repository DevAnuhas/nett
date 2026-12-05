/**
 * Whether sign-in offers the emailed 6-digit code (D-046). Off by default: on the free tier the
 * built-in mailer cannot have its templates changed, so the live email carries only a link. The
 * code step is turned on (NETT_EMAIL_CODES=on) only once custom SMTP and the code templates are
 * configured and verified; until then the screen never asks for a code the email does not send.
 * Pure.
 */
import { CODE_LIFETIME_SECONDS } from './limits';

/** Only the exact value `on` enables codes; anything else (unset, typo) keeps the safe default. */
export function parseEmailCodes(value: string | undefined): boolean {
  return value === 'on';
}

export interface EmailStepCopy {
  submit: string;
  submitting: string;
  /** "I have a code": only when the email carries one. */
  offersHaveCode: boolean;
  /** Shown after a send when the email carries a link only (null when the code step follows). */
  sent: { title: string; body: string } | null;
  passkeyHint: string;
}

const LINK_MINUTES = CODE_LIFETIME_SECONDS / 60;

export function emailStepCopy(codes: boolean): EmailStepCopy {
  if (codes) {
    return {
      submit: 'Email me a code',
      submitting: 'Sending your code',
      offersHaveCode: true,
      sent: null,
      passkeyHint: 'Works once you have added a passkey after signing in with a code.',
    };
  }
  return {
    submit: 'Email me a sign-in link',
    submitting: 'Sending your link',
    offersHaveCode: false,
    sent: {
      title: 'Check your email',
      body: `Open the sign-in link from Nett within ${LINK_MINUTES} minutes; it works once. It opens in your browser, so in the Home Screen app sign in with a passkey instead. No passkey yet? Open the link, sign in in your browser, add the passkey Nett offers, then sign in here with it.`,
    },
    passkeyHint: 'Works once you have added a passkey after signing in.',
  };
}
