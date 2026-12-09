import type { ReactElement } from 'react';
import { SiteLink } from './site-link';
import styles from './ui.module.css';

interface InlineLinkProps {
  /** A path on the website ('/privacy#deletion'), or a full address that leaves it. */
  href: string;
  children: string;
}

/** A link inside a sentence: the accent colour and an underline, so it reads as one. */
export function InlineLink({ href, children }: InlineLinkProps): ReactElement {
  return (
    <SiteLink href={href} className={styles.inlineLink}>
      {children}
    </SiteLink>
  );
}
