import { Check, Mail, TriangleAlert } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { CategoryMark } from '@/components/ui/category-mark';
import uiStyles from '@/components/ui/ui.module.css';
import { cx } from '@/lib/cx';
import styles from './state.module.css';

interface StatusProps {
  /** `done`: it went through. `mail`: the next step is in an email. `attention`: it did not go through. */
  kind: 'done' | 'mail' | 'attention';
  /** What you are looking at and what to do next, one paragraph each. The page's title says what happened. */
  text: readonly string[];
  /** The ways on from here. */
  children: ReactNode;
}

/** The answer to something the reader just did: one mark, what it means, what to do. */
export function Status({ kind, text, children }: StatusProps): ReactElement {
  return (
    <div className={cx(uiStyles.card, styles.state)}>
      {kind === 'done' ? <CategoryMark color="green" icon={Check} /> : null}
      {kind === 'mail' ? <CategoryMark color="blue" icon={Mail} /> : null}
      {kind === 'attention' ? (
        <span className={styles.mark}>
          <TriangleAlert aria-hidden="true" />
        </span>
      ) : null}
      {text.map((paragraph) => (
        <p key={paragraph} className={styles.statusText}>
          {paragraph}
        </p>
      ))}
      <div className={styles.actions}>{children}</div>
    </div>
  );
}
