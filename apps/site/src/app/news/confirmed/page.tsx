import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { NewsResult } from '@/components/news/news-result';

export const metadata: Metadata = { title: 'You are subscribed', robots: { index: false, follow: false } };

const TEXT = [
  'News comes from news@news.nettsavings.com: occasional product news, and nothing else.',
  'Every email has an unsubscribe link, and it works with one press.',
];

/** After the confirmation button, when the token was good: the address is subscribed. */
export default function NewsConfirmedPage(): ReactElement {
  return (
    <NewsResult
      kind="done"
      title="You are subscribed"
      lead="Nett news will come to your inbox."
      text={TEXT}
    />
  );
}
