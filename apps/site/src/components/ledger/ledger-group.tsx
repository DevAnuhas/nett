import type { ReactElement } from 'react';
import { cx } from '@/lib/cx';
import type { DemoRow } from '@/lib/demo/ledger';
import uiStyles from '@/components/ui/ui.module.css';
import { LedgerRow } from './ledger-row';
import styles from './ledger.module.css';

interface LedgerGroupProps {
  /** Sits straight on the sheet, above the card. */
  title: string;
  /** Trailing the title: a total, or a count. */
  note: string;
  rows: readonly DemoRow[];
}

/** A titled group of rows in a card, as every list in Nett is drawn. */
export function LedgerGroup({ title, note, rows }: LedgerGroupProps): ReactElement {
  return (
    <div>
      <div className={styles.groupHead}>
        <span className={styles.groupTitle}>{title}</span>
        <span className={styles.groupNote}>{note}</span>
      </div>
      <ul className={cx(uiStyles.card, styles.rows)}>
        {rows.map((row) => (
          <LedgerRow key={row.id} row={row} />
        ))}
      </ul>
    </div>
  );
}
