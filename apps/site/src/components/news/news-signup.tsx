import type { ReactElement } from 'react';
import { InlineLink } from '@/components/ui/inline-link';
import { SubmitButton } from '@/components/ui/submit-button';
import {
  MAX_EMAIL_LENGTH,
  NEWS_CONSENT,
  NEWS_FIELDS,
  NEWS_SOURCE,
  NEWS_SUBSCRIBE_URL,
} from '@/lib/news/contract';
import styles from './news.module.css';

/**
 * The footer's news signup: one plain text field and one button, posting straight to the `news`
 * function (lib/news/contract.ts). The website keeps nothing and sees nothing of what is typed.
 *
 * Nothing is ticked for anyone. The consent is the line beside the button; its version goes with
 * the address, and the address is subscribed only after its owner confirms from the email (D-176).
 * A plain form post, so it works without JavaScript: the function answers by sending the reader to
 * one of the /news pages.
 */
export function NewsSignup({ open }: { open: boolean }): ReactElement {
  if (!open) {
    return (
      <section id="news" aria-labelledby="news-title" className={styles.signup}>
        <h2 id="news-title" className={styles.title}>
          Nett news by email
        </h2>
        <p className={styles.about}>News by email is not open yet. Check back soon.</p>
      </section>
    );
  }
  return (
    <section id="news" aria-labelledby="news-title" className={styles.signup}>
      <h2 id="news-title" className={styles.title}>
        Nett news by email
      </h2>
      <p className={styles.about}>Occasional product news: new banks, new features, what changed.</p>
      <form method="post" action={NEWS_SUBSCRIBE_URL} className={styles.signup}>
        <input type="hidden" name={NEWS_FIELDS.source} value={NEWS_SOURCE} />
        <input type="hidden" name={NEWS_FIELDS.consentVersion} value={NEWS_CONSENT.version} />
        <label htmlFor="news-email" className={styles.label}>
          Email address
        </label>
        <div className={styles.row}>
          <input
            id="news-email"
            className={styles.field}
            name={NEWS_FIELDS.email}
            type="text"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={MAX_EMAIL_LENGTH}
            placeholder="you@example.com"
            aria-describedby="news-consent"
          />
          <SubmitButton variant="secondary">Sign up for news</SubmitButton>
        </div>
        <p id="news-consent" className={styles.consent}>
          {NEWS_CONSENT.text} <InlineLink href="/privacy#news">How news email works</InlineLink>
        </p>
      </form>
    </section>
  );
}
