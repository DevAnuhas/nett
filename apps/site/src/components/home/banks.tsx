import type { ReactElement } from 'react';
import uiStyles from '@/components/ui/ui.module.css';
import { cx } from '@/lib/cx';
import { INDEPENDENCE_LINE, addableInstitutions, institutionsRead } from '@/lib/institutions';
import { BankTile } from './bank-tile';
import styles from './home.module.css';

/**
 * Your banks, as two lists built from the catalog and the parser registry: the banks Nett reads,
 * and every bank and wallet an account can be added at. Neither is typed by hand, and neither says
 * more than the product does.
 */
export function Banks(): ReactElement {
  return (
    <>
      <div className={styles.bankGroup}>
        <h3 className={styles.bankHeading}>Nett reads texts and statements from</h3>
        <ul className={cx(uiStyles.card, styles.banks)}>
          {institutionsRead().map((institution) => (
            <BankTile key={institution.code} institution={institution} />
          ))}
        </ul>
      </div>
      <div className={styles.bankGroup}>
        <h3 className={styles.bankHeading}>Add an account at any of these</h3>
        <ul className={cx(uiStyles.card, styles.banks)}>
          {addableInstitutions().map((institution) => (
            <BankTile key={institution.code} institution={institution} />
          ))}
        </ul>
      </div>
      <div className={styles.bankGroup}>
        <p>Nett never asks for your bank password and never logs in to your bank.</p>
        <p className={styles.note}>{INDEPENDENCE_LINE}</p>
      </div>
    </>
  );
}
