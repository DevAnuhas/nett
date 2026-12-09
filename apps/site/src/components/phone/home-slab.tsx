import { currencyPrefix, formatMoneyWhole } from '@nett/core/money.ts';
import { BatteryFull, Info, Signal, User, Wifi } from 'lucide-react';
import type { ReactElement } from 'react';
import { SAFE_TO_SPEND } from '@/lib/demo/ledger';
import { CycleTrack } from './cycle-track';
import styles from './phone.module.css';

/** "Rs 6,103" as its two parts: the small "Rs", then the figure. */
function wholeParts(): { currency: string; figure: string } {
  const prefix = currencyPrefix(SAFE_TO_SPEND.today.currency);
  return { currency: prefix.trim(), figure: formatMoneyWhole(SAFE_TO_SPEND.today).slice(prefix.length) };
}

/**
 * The app's Home slab: the greeting, then Safe to spend today, in whole rupees because it is an
 * estimate, with the cycle bar and the facts line under it (docs/design/components.md).
 */
export function HomeSlab(): ReactElement {
  const { currency, figure } = wholeParts();
  return (
    <div className={`${styles.appSlab} slab-ground`}>
      <div className={styles.status}>
        <span>9:41</span>
        <span className={styles.statusIcons}>
          <Signal />
          <Wifi />
          <BatteryFull />
        </span>
      </div>
      <div className={styles.greetingRow}>
        <span className={styles.greeting}>{SAFE_TO_SPEND.greeting}</span>
        <span className={styles.profile}>
          <User />
        </span>
      </div>
      <div className={styles.heading}>
        Safe to spend today <Info />
      </div>
      <span className={styles.figure}>
        <span className={styles.figureCurrency}>{currency}</span>
        {figure}
      </span>
      <CycleTrack percent={SAFE_TO_SPEND.cycleProgressPercent} />
      <div className={styles.facts}>
        <span>
          <span className={styles.fact}>{formatMoneyWhole(SAFE_TO_SPEND.leftThisCycle)}</span> left
        </span>
        <span>
          <span className={styles.fact}>{SAFE_TO_SPEND.daysToPayday} days</span> to {SAFE_TO_SPEND.payday}
        </span>
      </div>
    </div>
  );
}
