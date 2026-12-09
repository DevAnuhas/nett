import type { ReactElement, ReactNode } from 'react';
import styles from './home.module.css';

interface HomeSectionProps {
  /** The anchor the header links to (/#banks). */
  id: string;
  title: string;
  children: ReactNode;
}

/** One section of Home: a headline in Outfit, in ink, then what it has to show. */
export function HomeSection({ id, title, children }: HomeSectionProps): ReactElement {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={styles.section}>
      <h2 id={`${id}-title`} className={styles.sectionTitle}>
        {title}
      </h2>
      {children}
    </section>
  );
}
