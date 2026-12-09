import { LEGAL_LINKS } from '@nett/core/legal-links.ts';
import type { ReactElement } from 'react';
import { ChevronLink } from '@/components/ui/chevron-link';
import styles from './legal.module.css';

/** Help and the legal pages, each a link that looks like one: the list every Nett app shows (packages/core). */
export function LegalLinks(): ReactElement {
  return (
    <nav aria-label="Help and legal" className={styles.links}>
      {LEGAL_LINKS.map((link) => (
        <ChevronLink key={link.href} href={link.href}>
          {link.label}
        </ChevronLink>
      ))}
    </nav>
  );
}
