import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { NewsResult } from '@/components/news/news-result';

export const metadata: Metadata = { title: 'This link has expired', robots: { index: false, follow: false } };

const TEXT = ['A confirmation link works once, for 7 days.', 'Sign up again and Nett will send a new one.'];

/** After the confirmation button, when the token was used before, is older than 7 days, or was never one. */
export default function NewsLinkExpiredPage(): ReactElement {
  return (
    <NewsResult
      kind="attention"
      title="This link has expired"
      lead="It was used already, or it is more than 7 days old."
      text={TEXT}
      again
    />
  );
}
