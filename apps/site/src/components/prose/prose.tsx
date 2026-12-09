import type { ReactElement, ReactNode } from 'react';
import styles from './prose.module.css';

/** One column of long-form reading, styled as a whole: headings, lists, links, code. */
export function Prose({ children }: { children: ReactNode }): ReactElement {
  return <div className={styles.prose}>{children}</div>;
}
