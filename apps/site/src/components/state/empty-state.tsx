import type { ReactElement, ReactNode } from 'react';
import uiStyles from '@/components/ui/ui.module.css';
import { cx } from '@/lib/cx';
import styles from './state.module.css';

interface EmptyStateProps {
  /** What is not here yet. */
  title: string;
  /** What will appear here. */
  text: string;
  /** The one action: the way to fill it, or to hear when it fills. */
  children: ReactNode;
}

/** Empty: a card with a headline, one line and one action. No picture (docs/design/components.md, States). */
export function EmptyState({ title, text, children }: EmptyStateProps): ReactElement {
  return (
    <div className={cx(uiStyles.card, styles.state)}>
      <h2 className={styles.title}>{title}</h2>
      <p className={styles.text}>{text}</p>
      <div className={styles.actions}>{children}</div>
    </div>
  );
}
