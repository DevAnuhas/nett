import type { ReactElement } from 'react';
import styles from './brand.module.css';

/** Where the mark sits: the slab is dark in both themes, the page follows the theme. */
export type BrandTone = 'slab' | 'page';

/** The equals sign drawn as two fanned bars. Decorative: the word "Nett" always sits beside it. */
export function Mark({ tone }: { tone: BrandTone }): ReactElement {
  return (
    <span className={styles.mark} data-tone={tone} aria-hidden="true">
      <span className={`${styles.bar} ${styles.top}`} />
      <span className={`${styles.bar} ${styles.bottom}`} />
    </span>
  );
}
