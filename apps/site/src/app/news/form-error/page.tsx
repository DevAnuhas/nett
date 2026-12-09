import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { NewsResult } from '@/components/news/news-result';

export const metadata: Metadata = {
  title: 'That address did not go through',
  robots: { index: false, follow: false },
};

const TEXT = [
  'Check the email address for a typo, then sign up again.',
  'It needs to be one address, like you@example.com.',
];

/** After the footer form, when what was typed is not an address the news function can use. */
export default function NewsFormErrorPage(): ReactElement {
  return (
    <NewsResult
      kind="attention"
      title="That address did not go through"
      lead="Nett could not use what was typed."
      text={TEXT}
      again
    />
  );
}
