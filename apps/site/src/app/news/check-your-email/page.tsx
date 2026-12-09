import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { NewsResult } from '@/components/news/news-result';

export const metadata: Metadata = { title: 'Check your email', robots: { index: false, follow: false } };

const TEXT = [
  'If that address is not subscribed yet, an email from Nett is on its way. Press the button in it to confirm.',
  'The link works once, for 7 days. No email after a few minutes? Check the address and your spam folder, then sign up again.',
];

/** After the footer form: the same page whether the address is new or already subscribed, so the form never says who is on the list. */
export default function NewsCheckYourEmailPage(): ReactElement {
  return <NewsResult kind="mail" title="Check your email" lead="One more step, in your inbox." text={TEXT} />;
}
