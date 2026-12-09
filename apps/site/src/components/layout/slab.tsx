import type { ReactElement, ReactNode } from 'react';
import styles from './layout.module.css';

/** The dark, softly lit opening of a page. It scrolls away with the content. */
export function Slab({ children }: { children: ReactNode }): ReactElement {
  return <div className={`${styles.slab} slab-ground on-slab`}>{children}</div>;
}
