import type { ReactElement } from 'react';
import { ButtonLink } from '@/components/ui/button-link';
import { primaryAction } from '@/lib/app-store';
import { cx } from '@/lib/cx';
import styles from './home.module.css';

/**
 * The closing band: the slab again, with the page's action once more. It is an outline here, so the
 * mint button at the top stays the page's one.
 */
export function Closing(): ReactElement {
  const primary = primaryAction();
  return (
    <section className={cx(styles.closing, 'slab-ground', 'on-slab')} aria-labelledby="closing-title">
      <h2 id="closing-title" className={styles.closingTitle}>
        See what you can spend today.
      </h2>
      <ButtonLink href={primary.href} variant="secondary" onSlab>
        {primary.label}
      </ButtonLink>
    </section>
  );
}
