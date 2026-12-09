import { formatMoneyWhole } from '@nett/core/money.ts';
import type { ReactElement } from 'react';
import { PreviewLine } from '@/components/ledger/preview-line';
import uiStyles from '@/components/ui/ui.module.css';
import { SAFE_TO_SPEND } from '@/lib/demo/ledger';
import { Feature } from './feature';
import styles from './home.module.css';

const TEXT = [
  'Your last pay, less the bills still to come and what you save, spread over the days to your next payday. In whole rupees, because cents on an estimate would be false precision.',
  'Before your first payday lands, Nett shows no number rather than a guess.',
];

/** Safe to spend: what it is, and what one more spend would do to it, before anything is written. */
export function SafeToSpend(): ReactElement {
  return (
    <Feature text={TEXT} flip>
      <div className={styles.stack}>
        <dl className={uiStyles.card}>
          <div className={styles.stat}>
            <dt>Left this cycle</dt>
            <dd className={styles.statValue}>{formatMoneyWhole(SAFE_TO_SPEND.leftThisCycle)}</dd>
          </div>
          <div className={styles.stat}>
            <dt>Next payday</dt>
            <dd className={styles.statValue}>
              {SAFE_TO_SPEND.daysToPayday} days, on {SAFE_TO_SPEND.payday}
            </dd>
          </div>
        </dl>
        <PreviewLine from={SAFE_TO_SPEND.today} to={SAFE_TO_SPEND.afterSpend} />
      </div>
    </Feature>
  );
}
