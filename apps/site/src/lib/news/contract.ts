/**
 * The news signup's contract with the `news` Edge Function (docs/email.md, "The `news` function's
 * public endpoints", D-176). The website holds no key and no subscriber data: it renders a form and
 * a confirmation button, and both post straight to the function, which owns the pending signups,
 * the tokens, the sending and the record of consent.
 *
 * Everything the two sides must agree on is in this one module: both addresses, the field names,
 * the pages the function sends people back to, and the version of the words a person agrees to.
 */

/** The footer form posts here: `email`, `source` and `consent_version`, as a plain form. */
export const NEWS_SUBSCRIBE_URL = 'https://qvyiwmqswyertmqhqugc.supabase.co/functions/v1/news/subscribe';

/** The confirmation button posts the email's token here, as field `t`. */
export const NEWS_CONFIRM_URL = 'https://qvyiwmqswyertmqhqugc.supabase.co/functions/v1/news/confirm';

/** The one origin, besides its own, that a form on the website may post to (lib/security/headers.ts). */
export const NEWS_FUNCTION_ORIGIN = new URL(NEWS_SUBSCRIBE_URL).origin;

export const NEWS_FIELDS = {
  email: 'email',
  source: 'source',
  consentVersion: 'consent_version',
  token: 't',
} as const;

/** Where this signup happens. The function records it with the consent. */
export const NEWS_SOURCE = 'footer';

/**
 * What a person agrees to when they sign up in the footer: the words beside the button, and their
 * version, which the form sends so the record of consent names what was read. Nothing is ticked
 * for anyone: typing an address and pressing the button is the request, and only the button in the
 * confirmation email subscribes it.
 *
 * Change the version whenever the words change. Wording is proposed: the owner and counsel confirm
 * it (docs/site.md).
 */
export const NEWS_CONSENT = {
  version: 'footer-2026-12-10',
  text: 'By signing up you agree to get Nett news by email. Nett first sends one email to check the address is yours, and nothing more until you confirm. You can unsubscribe from any email.',
} as const;

/**
 * The pages the function answers a form post with (a 303 to nettsavings.com). The answer is the
 * same for a new and an already-subscribed address, so the form never says who is on the list.
 */
export const NEWS_PAGES = {
  /** The link in the confirmation email opens this page, with the token as `?t=`. */
  confirm: '/news/confirm',
  checkYourEmail: '/news/check-your-email',
  tryTomorrow: '/news/try-tomorrow',
  formError: '/news/form-error',
  confirmed: '/news/confirmed',
  linkExpired: '/news/link-expired',
} as const;

/** The longest address the field takes (RFC 5321's limit on a path). The function decides what is valid. */
export const MAX_EMAIL_LENGTH = 254;

/**
 * Whether the footer shows the form. It posts to the `news` function, so it must stay false on a
 * website that goes live before that function does: a form that leads to an error is worse than a
 * line saying news is not open yet.
 */
export const NEWS_SIGNUP_OPEN = false as boolean;
