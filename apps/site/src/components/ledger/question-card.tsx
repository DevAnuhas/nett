import { formatMoney } from '@nett/core/money.ts';
import { Check, ChevronRight } from 'lucide-react';
import type { ReactElement } from 'react';
import { Chip } from '@/components/ui/chip';
import uiStyles from '@/components/ui/ui.module.css';
import { cx } from '@/lib/cx';
import { QUESTION } from '@/lib/demo/ledger';
import styles from './ledger.module.css';

/**
 * One question in plain words with the amount in bold: the guess first, with its reason, then the
 * other answers, and "Something else" dashed. A picture of the card, with made-up data: nothing in
 * it is a control.
 */
export function QuestionCard(): ReactElement {
  return (
    <div>
      <div className={styles.groupHead}>
        <span className={styles.groupTitle}>1 question</span>
        <span className={styles.groupLink}>
          All questions <ChevronRight aria-hidden="true" />
        </span>
      </div>
      <div className={cx(uiStyles.card, styles.question)}>
        <p>
          <span className={styles.questionAmount}>{formatMoney(QUESTION.amount)}</span> at {QUESTION.merchant}{' '}
          on {QUESTION.day}. What was it?
        </p>
        <div className={styles.guess}>
          <span className={styles.guessText}>
            <span className={styles.guessLabel}>{QUESTION.guess.label}</span>
            <span className={styles.guessReason}>{QUESTION.guess.reason}</span>
          </span>
          <span className={styles.tick}>
            <Check aria-hidden="true" strokeWidth={3} />
          </span>
        </div>
        <div className={styles.others}>
          {QUESTION.others.map((answer) => (
            <Chip key={answer}>{answer}</Chip>
          ))}
          <Chip kind="dashed">{QUESTION.somethingElse}</Chip>
        </div>
      </div>
    </div>
  );
}
