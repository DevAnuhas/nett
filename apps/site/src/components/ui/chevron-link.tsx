import { ChevronRight } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { cx } from '@/lib/cx';
import { SiteLink } from './site-link';
import styles from './ui.module.css';

interface ChevronLinkProps {
  href: string;
  onSlab?: boolean;
  children: ReactNode;
}

/** A text link that goes somewhere: accent text and a chevron, never plain muted text. */
export function ChevronLink({ href, onSlab = false, children }: ChevronLinkProps): ReactElement {
  return (
    <SiteLink href={href} className={cx(styles.chevronLink, onSlab && styles.onSlab)}>
      {children}
      <ChevronRight aria-hidden="true" className={styles.chevron} />
    </SiteLink>
  );
}
