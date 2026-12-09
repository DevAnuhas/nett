import { TriangleAlert } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import styles from './state.module.css';

interface NoticeProps {
  /** What the reader is looking at, in a few words. */
  title: string;
  /** The landmark's name, for someone who cannot see it. */
  label: string;
  children: ReactNode;
}

/** Something the reader must know before reading on: amber, because amber means "look at this". */
export function Notice({ title, label, children }: NoticeProps): ReactElement {
  return (
    <aside aria-label={label} className={styles.note}>
      <TriangleAlert aria-hidden="true" className={styles.noteMark} />
      <div>
        <p className={styles.noteTitle}>{title}</p>
        <div className={styles.noteText}>{children}</div>
      </div>
    </aside>
  );
}
