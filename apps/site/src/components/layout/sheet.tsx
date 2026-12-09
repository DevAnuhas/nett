import type { ReactElement, ReactNode } from 'react';
import styles from './layout.module.css';

/** The surface that slides over the slab and carries everything else. */
export function Sheet({ children }: { children: ReactNode }): ReactElement {
  return <div className={styles.sheet}>{children}</div>;
}
