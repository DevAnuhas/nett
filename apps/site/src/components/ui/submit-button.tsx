import type { ReactElement, ReactNode } from 'react';
import { cx } from '@/lib/cx';
import styles from './ui.module.css';

interface SubmitButtonProps {
  variant: 'primary' | 'secondary';
  children: ReactNode;
}

/** The button that sends a form. Its label is the outcome. */
export function SubmitButton({ variant, children }: SubmitButtonProps): ReactElement {
  return (
    <button type="submit" className={cx(styles.button, styles[variant])}>
      {children}
    </button>
  );
}
