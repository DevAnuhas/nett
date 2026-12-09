import type { ReactElement } from 'react';
import styles from './ui.module.css';

interface ChipProps {
  /** `dashed` is "Something else". `code` is an identifier, set in a fixed-width face. */
  kind?: 'dashed' | 'code';
  children: string;
}

/** A pill that names a choice or a thing. Not a control here: the website only shows them. */
export function Chip({ kind, children }: ChipProps): ReactElement {
  return (
    <span className={styles.chip} data-kind={kind}>
      {children}
    </span>
  );
}
