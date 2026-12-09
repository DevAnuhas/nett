import type { ReactElement, ReactNode } from 'react';
import { cx } from '@/lib/cx';
import { SiteLink } from './site-link';
import styles from './ui.module.css';

interface ButtonLinkProps {
  href: string;
  /** `primary` is the one mint button of a page. `slabControl` is a quiet control on the slab. */
  variant: 'primary' | 'secondary' | 'slabControl';
  /** Set on the slab, where the outline and text take the slab's colours. */
  onSlab?: boolean;
  children: ReactNode;
}

/** A link drawn as a button: it goes somewhere, and its label says where. */
export function ButtonLink({ href, variant, onSlab = false, children }: ButtonLinkProps): ReactElement {
  return (
    <SiteLink href={href} className={cx(styles.button, styles[variant], onSlab && styles.onSlab)}>
      {children}
    </SiteLink>
  );
}
