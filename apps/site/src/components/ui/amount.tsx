import { formatMoney } from '@nett/core/money.ts';
import type { Money } from '@nett/core/types.ts';
import type { ReactElement } from 'react';
import styles from './ui.module.css';

interface AmountProps {
  money: Money;
  /**
   * `out` is money out: text colour with a true minus. `in` is money in: green with a plus.
   * `plain` is a balance or a transfer: no sign.
   */
  kind: 'out' | 'in' | 'plain';
}

/** An amount in a row: Outfit SemiBold, tabular, one line. No amount is ever red. */
export function Amount({ money, kind }: AmountProps): ReactElement {
  const signed = kind === 'out' ? { minor: -Math.abs(money.minor), currency: money.currency } : money;
  return (
    <span className={styles.amount} data-kind={kind}>
      {formatMoney(signed, { sign: kind === 'in' ? 'always' : 'auto' })}
    </span>
  );
}
