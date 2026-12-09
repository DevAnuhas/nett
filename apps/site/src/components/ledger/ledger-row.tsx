import { BadgeCheck } from 'lucide-react';
import type { ReactElement } from 'react';
import { Amount } from '@/components/ui/amount';
import type { DemoRow } from '@/lib/demo/ledger';
import styles from './ledger.module.css';
import { RowMark } from './row-mark';

/** A mark, a name with one supporting line, and an amount with one supporting line. The name wraps; the amount never does. */
export function LedgerRow({ row }: { row: DemoRow }): ReactElement {
  return (
    <li className={styles.row}>
      <RowMark mark={row.mark} />
      <span className={styles.text}>
        <span className={styles.title}>{row.title}</span>
        <span className={styles.support}>
          {row.verified === true ? <BadgeCheck aria-hidden="true" className={styles.verified} /> : null}
          {row.support}
        </span>
      </span>
      <span className={styles.end}>
        <Amount money={row.amount} kind={row.kind} />
        <span className={styles.endSupport}>{row.amountSupport}</span>
      </span>
    </li>
  );
}
