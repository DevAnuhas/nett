import { formatMoneyWhole } from '@nett/core/money.ts';
import type { Money } from '@nett/core/types.ts';
import { Equal } from 'lucide-react';
import type { ReactElement } from 'react';
import styles from './ledger.module.css';

interface PreviewLineProps {
  from: Money;
  to: Money;
}

/**
 * Before anything is written: a quiet mint-washed line that says the consequence in full. Safe to
 * spend is an estimate, so both figures are in whole rupees.
 */
export function PreviewLine({ from, to }: PreviewLineProps): ReactElement {
  return (
    <p className={styles.preview}>
      <Equal aria-hidden="true" className={styles.previewMark} />
      <span>
        Safe to spend today goes from <span className={styles.previewAmount}>{formatMoneyWhole(from)}</span>{' '}
        to <span className={styles.previewAmount}>{formatMoneyWhole(to)}</span>.
      </span>
    </p>
  );
}
