'use client';
import { usePathname } from 'next/navigation';
import type { ReactElement } from 'react';
import { SiteLink } from '@/components/ui/site-link';
import { isCurrent } from '@/lib/nav';
import type { NavLink } from '@/lib/nav';
import styles from './header.module.css';

/** The header's links on wide windows. Marks the page the reader is on. */
export function SiteNav({ links }: { links: readonly NavLink[] }): ReactElement {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className={styles.nav}>
      <ul className={styles.navList}>
        {links.map((link) => (
          <li key={link.href}>
            <SiteLink href={link.href} className={styles.navLink} current={isCurrent(link.href, pathname)}>
              {link.label}
            </SiteLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
