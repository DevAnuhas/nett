import type { ReactElement } from 'react';
import styles from './brand.module.css';
import { Mark } from './mark';
import type { BrandTone } from './mark';

/** The mark and the name, "Nett" with a capital N in Outfit SemiBold. */
export function Wordmark({ tone }: { tone: BrandTone }): ReactElement {
  return (
    <span className={styles.wordmark} data-tone={tone}>
      <Mark tone={tone} />
      Nett
    </span>
  );
}
