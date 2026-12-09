import type { ReactElement, ReactNode } from 'react';
import styles from './legal.module.css';

interface LegalSectionProps {
  /** The anchor other pages link to (/privacy#deletion). */
  id: string;
  title: string;
  children: ReactNode;
}

/** One section of a legal page: a heading people can link to, then plain paragraphs and lists. */
export function LegalSection({ id, title, children }: LegalSectionProps): ReactElement {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={styles.section}>
      <h2 id={`${id}-title`}>{title}</h2>
      {children}
    </section>
  );
}
