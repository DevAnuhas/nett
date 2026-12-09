import type { ReactElement } from 'react';
import { SiteLink } from '@/components/ui/site-link';
import type { NavLink } from '@/lib/nav';
import styles from './footer.module.css';

/** One link in the footer. */
export function FooterLink({ link }: { link: NavLink }): ReactElement {
  return (
    <SiteLink className={styles.link} href={link.href}>
      {link.label}
    </SiteLink>
  );
}
