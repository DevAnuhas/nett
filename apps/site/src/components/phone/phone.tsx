import { formatMoney, formatMoneyWhole } from '@nett/core/money.ts';
import type { ReactElement } from 'react';
import { LedgerGroup } from '@/components/ledger/ledger-group';
import { QuestionCard } from '@/components/ledger/question-card';
import { ACCOUNTS, ACCOUNTS_TOTAL, QUESTION, SAFE_TO_SPEND } from '@/lib/demo/ledger';
import { HomeSlab } from './home-slab';
import styles from './phone.module.css';

/** What the picture shows, for someone who cannot see it. */
const DESCRIPTION = `The Nett app on an iPhone, with made-up figures. Safe to spend today: ${formatMoneyWhole(SAFE_TO_SPEND.today)}. ${formatMoneyWhole(SAFE_TO_SPEND.leftThisCycle)} left, ${SAFE_TO_SPEND.daysToPayday} days to payday. One question: ${formatMoney(QUESTION.amount)} at ${QUESTION.merchant}, with ${QUESTION.guess.label} as the guess. Two bank accounts, each verified to 8 Dec.`;

/**
 * The picture on the website's hero: the app's Home screen in a phone, built from the design system
 * with made-up data. One image to assistive technology, with its figures in words; nothing inside
 * it can be focused or pressed.
 */
export function Phone(): ReactElement {
  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a picture composed of elements, not a file an <img> could load
    <div className={styles.phone} role="img" aria-label={DESCRIPTION}>
      <div className={styles.island} />
      <div className={styles.screen} aria-hidden="true">
        <HomeSlab />
        <div className={styles.appSheet}>
          <QuestionCard />
          <LedgerGroup title="Accounts" note={formatMoney(ACCOUNTS_TOTAL)} rows={ACCOUNTS} />
        </div>
      </div>
    </div>
  );
}
