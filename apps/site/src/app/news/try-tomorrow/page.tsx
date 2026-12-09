import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { NewsResult } from '@/components/news/news-result';

export const metadata: Metadata = { title: 'Try again tomorrow', robots: { index: false, follow: false } };

const TEXT = [
  'Nett sends a limited number of confirmation emails each day, and today’s are used up.',
  'Please sign up again tomorrow. Nothing else is wrong.',
];

/** After the footer form, on a day the news function has sent all the confirmation emails it may. */
export default function NewsTryTomorrowPage(): ReactElement {
  return (
    <NewsResult
      kind="attention"
      title="Try again tomorrow"
      lead="Nett could not send your confirmation email today."
      text={TEXT}
    />
  );
}
